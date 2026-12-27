import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/types";
import { decodeHandCursor, handsRepo } from "../src/repos/hands";
import { statsRepo, type HandReveal } from "../src/repos/stats";
import type { HandRecord } from "../src/stats/types";
import { addr, freshDb } from "./helpers";

const ME = addr(0xabc);
const OTHER = addr(0xdef);
const SCOPE = "2017:0xledger";
const AT = new Date("2026-03-01T12:00:00.123Z");

/** The small blind folds: `loser` loses 5, `winner` wins 5. */
function blinds(n: number, endedAt: Date, loser = ME, winner = OTHER): HandRecord {
  return {
    handId: `${SCOPE}:${n}`,
    tableId: `${SCOPE}:3`,
    endedAt,
    bigBlindWei: 10n,
    lastStreetDealt: "preflop",
    seats: [
      { seat: 0, player: loser },
      { seat: 1, player: winner },
    ],
    actions: [
      { street: "preflop", seat: 0, type: "postSmallBlind", amountWei: 5n },
      { street: "preflop", seat: 1, type: "postBigBlind", amountWei: 10n },
      { street: "preflop", seat: 0, type: "fold", amountWei: 0n },
    ],
    showdownSeats: [],
    results: [
      { seat: 0, committedWei: 5n, collectedWei: 0n },
      { seat: 1, committedWei: 10n, collectedWei: 15n },
    ],
    rakeWei: 0n,
  };
}

let db: Db;
beforeEach(async () => {
  db = await freshDb();
});
afterEach(async () => {
  await db.close();
});

const store = (hand: HandRecord & HandReveal, source: "seed" | "chain" = "chain") => statsRepo(db, new Set()).ingestHand(hand, source);

describe("a player's own hands", () => {
  it("lists them newest first, with the caller's own cards and never another player's", async () => {
    await store({
      ...blinds(1, AT),
      board: [0, 13, 26],
      settleTxHash: `0x${"a".repeat(64)}`,
      holes: new Map([
        [0, [12, 25]],
        [1, [38, 51]],
      ]),
    });
    await store(blinds(2, new Date(AT.getTime() + 1000), addr(1), addr(2)));
    await store(blinds(3, new Date(AT.getTime() + 2000)), "seed");

    const mine = await handsRepo(db).myHands(ME, 20, null);
    expect(mine.nextBefore).toBeNull();
    expect(mine.hands.map((h) => h.handNumber)).toEqual(["3", "1"]);
    expect(mine.hands[1]).toEqual({
      handId: `${SCOPE}:1`,
      handNumber: "1",
      tableId: `${SCOPE}:3`,
      tableNumber: 3,
      endedAt: AT.toISOString(),
      netWei: "-5",
      bigBlindWei: "10",
      holeCards: [12, 25],
      board: [0, 13, 26],
      settleTxHash: `0x${"a".repeat(64)}`,
      source: "chain",
    });
    expect(mine.hands[0]).toMatchObject({ source: "seed", holeCards: null, board: null, settleTxHash: null });

    const theirs = await handsRepo(db).myHands(OTHER, 20, null);
    expect(theirs.hands.map((h) => [h.handNumber, h.netWei, h.holeCards])).toEqual([
      ["3", "5", null],
      ["1", "5", [38, 51]],
    ]);
    expect(await handsRepo(db).myHands(addr(0x999), 20, null)).toEqual({ hands: [], nextBefore: null });
  });

  it("keeps an empty board apart from an unknown one", async () => {
    await store({ ...blinds(1, AT), board: [] });
    expect((await handsRepo(db).myHands(ME, 20, null)).hands[0]?.board).toEqual([]);
  });

  it("stores the rake", async () => {
    await store(blinds(1, AT));
    expect(await db.query("select rake_wei::text as rake_wei from hands")).toEqual([{ rake_wei: "0" }]);
  });

  it("reads a row from before the new columns as nulls", async () => {
    await db.exec(`insert into hands (hand_id, table_id, ended_at, big_blind_wei, source) values ('old', 'seed-table-1', now(), 10, 'chain')`);
    await db.query(
      `insert into player_hand_facts (hand_id, address, ended_at, vpip, pfr, three_bet_opp, three_bet, cbet_opp, cbet,
         agg_postflop, calls_postflop, saw_flop, went_to_showdown, won_at_showdown, won_when_saw_flop, net_wei, net_centi_bb)
       values ('old', $1, now(), false, false, false, false, false, false, 0, 0, false, false, false, false, 1, 10)`,
      [ME],
    );
    expect((await handsRepo(db).myHands(ME, 20, null)).hands[0]).toMatchObject({
      handNumber: "old",
      tableNumber: null,
      holeCards: null,
      board: null,
      settleTxHash: null,
    });
  });

  it("pages through hands that ended at the same moment, each exactly once", async () => {
    for (let n = 1; n <= 5; n++) await store(blinds(n, AT));
    await store(blinds(6, new Date(AT.getTime() - 1)));
    const seen: string[] = [];
    const sizes: number[] = [];
    let before: string | null = null;
    do {
      const page: Awaited<ReturnType<ReturnType<typeof handsRepo>["myHands"]>> = await handsRepo(db).myHands(
        ME,
        2,
        before === null ? null : decodeHandCursor(before),
      );
      seen.push(...page.hands.map((h) => h.handNumber));
      sizes.push(page.hands.length);
      before = page.nextBefore;
    } while (before !== null);
    expect(seen).toEqual(["5", "4", "3", "2", "1", "6"]);
    expect(sizes).toEqual([2, 2, 2]);
    expect((await handsRepo(db).myHands(ME, 1, null)).hands).toHaveLength(1);
    expect((await handsRepo(db).myHands(ME, 50, null)).hands).toHaveLength(6);
  });

  it("lists hands of the same moment by hand number, across pages", async () => {
    for (const n of [9, 100, 12]) await store(blinds(n, AT));
    const seen: string[] = [];
    let before: string | null = null;
    do {
      const page: Awaited<ReturnType<ReturnType<typeof handsRepo>["myHands"]>> = await handsRepo(db).myHands(
        ME,
        1,
        before === null ? null : decodeHandCursor(before),
      );
      seen.push(...page.hands.map((h) => h.handNumber));
      before = page.nextBefore;
    } while (before !== null);
    expect(seen).toEqual(["100", "12", "9"]);
  });

  it("reads only a date the database takes and a hand id of the known shape", () => {
    const encode = (at: string, id: string): string => Buffer.from(`${at}|${id}`).toString("base64url");
    for (const at of [
      "0000-01-01T00:00:00.000Z",
      "1969-12-31T23:59:59.999Z",
      "-000001-01-01T00:00:00.000Z",
      "+010000-01-01T00:00:00.000Z",
      "+275760-01-01T00:00:00.000Z",
      "2026-02-30T00:00:00.000Z",
    ]) {
      expect([at, decodeHandCursor(encode(at, "x"))]).toEqual([at, null]);
    }
    for (const id of ["a b", "a'b", "a|b", "a".repeat(101)]) {
      expect([id, decodeHandCursor(encode(AT.toISOString(), id))]).toEqual([id, null]);
    }
    for (const id of [`2017:0x${"a1".repeat(20)}:123456`, "seed-000001"]) {
      expect(decodeHandCursor(encode(AT.toISOString(), id))).toEqual({ endedAt: AT, handId: id });
    }
    for (const at of ["1970-01-01T00:00:00.000Z", "9999-12-31T23:59:59.999Z"]) {
      expect(decodeHandCursor(encode(at, "x"))?.endedAt.toISOString()).toBe(at);
    }
  });

  it("reads no cursor it did not write", () => {
    const encode = (text: string): string => Buffer.from(text).toString("base64url");
    for (const bad of ["", "x", "!!!", encode("no separator"), encode("yesterday|a"), encode(`${AT.toISOString()}|`), encode(`${AT.toISOString()}|a\u0000b`)]) {
      expect(decodeHandCursor(bad)).toBeNull();
    }
    expect(decodeHandCursor(encode(`${AT.toISOString()}|${SCOPE}:1`))).toEqual({ endedAt: AT, handId: `${SCOPE}:1` });
  });
});
