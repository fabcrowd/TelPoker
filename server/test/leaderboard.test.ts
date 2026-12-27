import { MIN_HANDS_FOR_WINRATE } from "@telcoinpoker/shared";
import type { FastifyInstance } from "fastify";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, migrate } from "../src/db";
import type { Db } from "../src/db/types";
import { buildApp } from "../src/http/app";
import { authRepo } from "../src/repos/auth";
import { playersRepo } from "../src/repos/players";
import { statsRepo } from "../src/repos/stats";
import type { HandRecord } from "../src/stats/types";
import { addr, freshDb, testConfig } from "./helpers";

const TEL = 10n ** 18n;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The loser posts the small blind and folds, so the winner is up by exactly `amount`. */
function blindWon(handId: string, winner: `0x${string}`, loser: `0x${string}`, amount: bigint, endedAt = new Date()): HandRecord {
  return {
    handId,
    tableId: "t",
    endedAt,
    bigBlindWei: 2n * amount,
    lastStreetDealt: "preflop",
    seats: [{ seat: 0, player: loser }, { seat: 1, player: winner }],
    actions: [
      { street: "preflop", seat: 0, type: "postSmallBlind", amountWei: amount },
      { street: "preflop", seat: 1, type: "postBigBlind", amountWei: 2n * amount },
      { street: "preflop", seat: 0, type: "fold", amountWei: 0n },
    ],
    showdownSeats: [],
    results: [
      { seat: 0, committedWei: amount, collectedWei: 0n },
      { seat: 1, committedWei: 2n * amount, collectedWei: 3n * amount },
    ],
    rakeWei: 0n,
  };
}

describe("GET /api/leaderboard: total and the caller's own rank", () => {
  const TOP = addr(1), TIE_Z = addr(2), TIE_A = addr(3), LOSER = addr(4), HIDDEN = addr(5), STAFF = addr(6), NO_PROFILE = addr(7), NO_HANDS = addr(8);
  let db: Db;
  let app: FastifyInstance;

  beforeAll(async () => {
    db = await freshDb();
    const players = playersRepo(db);
    const stats = statsRepo(db, new Set());
    await players.createProfile(TOP, "Topper", "US");
    await players.createProfile(TIE_Z, "Zed_Tie", "GB");
    await players.createProfile(TIE_A, "amy_tie", "NL");
    await players.createProfile(LOSER, "Lower", "JP");
    await players.createProfile(HIDDEN, "Hidden_H", "FR");
    await players.createProfile(STAFF, "Excluded_X", "DE");
    await players.createProfile(NO_HANDS, "Newcomer", "SE");
    await players.updateProfile(HIDDEN, { showOnLeaderboards: false });
    await db.query("update players set excluded_reason = 'staff' where address = $1", [STAFF]);
    await stats.ingestHand(blindWon("top", TOP, LOSER, 5n * TEL), "chain");
    await stats.ingestHand(blindWon("tie-z", TIE_Z, LOSER, TEL), "chain");
    await stats.ingestHand(blindWon("tie-a", TIE_A, LOSER, TEL), "chain");
    await stats.ingestHand(blindWon("hidden", HIDDEN, LOSER, 9n * TEL), "chain");
    await stats.ingestHand(blindWon("staff", STAFF, LOSER, 9n * TEL), "chain");
    await stats.ingestHand(blindWon("no-profile", NO_PROFILE, LOSER, 9n * TEL), "chain");
    app = await buildApp({ config: testConfig(), db });
  });
  afterAll(async () => {
    await app.close();
    await db.close();
  });

  async function board(query: string, caller?: `0x${string}`) {
    const headers = caller ? { cookie: `tp_session=${await authRepo(db).createSession(caller)}` } : {};
    const res = await app.inject({ method: "GET", url: `/api/leaderboard?${query}`, headers });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toMatch(/0x[0-9a-fA-F]{40}/);
    return { body: res.body, ...(res.json() as { data: { rank: number; username: string }[]; meta: { total: number; you?: object | null } }) };
  }

  it("orders by net, breaks a tie by username and counts only ranked players", async () => {
    const { data, meta, body } = await board("metric=net&period=all");
    expect(data.map((r) => [r.rank, r.username])).toEqual([[1, "Topper"], [2, "amy_tie"], [3, "Zed_Tie"], [4, "Lower"]]);
    expect(meta.total).toBe(4);
    expect(body).not.toMatch(/Hidden_H|Excluded_X/);
  });

  it("sends no own entry to a signed-out caller, also with a dead session cookie", async () => {
    expect((await board("metric=net")).meta).not.toHaveProperty("you");
    const res = await app.inject({ method: "GET", url: "/api/leaderboard", headers: { cookie: "tp_session=dead" } });
    expect(res.statusCode).toBe(200);
    expect(res.json().meta).not.toHaveProperty("you");
  });

  it("sends the caller's own entry when the limit cuts it off, and keeps the total", async () => {
    const { data, meta } = await board("metric=net&period=all&limit=2", LOSER);
    expect(data.map((r) => r.username)).toEqual(["Topper", "amy_tie"]);
    expect(meta.total).toBe(4);
    expect(meta.you).toEqual({ rank: 4, username: "Lower", country: "JP", hands: 6, netWei: (-34n * TEL).toString(), bb100: null, bot: false, portrait: null });
  });

  it("carries each player's portrait in the list and in the caller's own entry", async () => {
    await playersRepo(db).updateProfile(TOP, { portrait: "3.0.5.2.9.1" });
    const { data, meta } = await board("metric=net&period=all", TOP);
    expect(data.map((r) => (r as { portrait?: string | null }).portrait)).toEqual(["3.0.5.2.9.1", null, null, null]);
    expect(meta.you).toMatchObject({ username: "Topper", portrait: "3.0.5.2.9.1" });
  });

  it("gives a listed caller the same entry as the list, and ranks per metric", async () => {
    const net = await board("metric=net&period=all", TIE_Z);
    expect(net.meta.you).toEqual(net.data[2]);
    expect((await board("metric=hands&period=all&limit=1", LOSER)).meta.you).toMatchObject({ rank: 1, hands: 6 });
  });

  it("sends null to a hidden, excluded, profile-less or handless caller, and never names them", async () => {
    for (const caller of [HIDDEN, STAFF, NO_PROFILE, NO_HANDS]) {
      const { meta, body } = await board("metric=net&period=all", caller);
      expect(meta.you).toBeNull();
      expect(meta.total).toBe(4);
      expect(body).not.toMatch(/Hidden_H|Excluded_X|Newcomer/);
    }
  });

  it("is empty with a total of 0 when nobody qualifies", async () => {
    const { data, meta } = await board("metric=bb100&period=all", TOP);
    expect(data).toEqual([]);
    expect(meta).toMatchObject({ total: 0, you: null });
  });

  it("counts no hand from before the reset, and deletes none", async () => {
    const other = await freshDb();
    try {
      const stats = statsRepo(other, new Set());
      const players = playersRepo(other);
      await players.createProfile(TOP, "Topper", "US");
      await players.createProfile(LOSER, "Lower", "JP");
      await stats.ingestHand(blindWon("before", TOP, LOSER, 7n * TEL, new Date(Date.now() - DAY_MS)), "chain");
      for (const metric of ["net", "hands", "bb100"] as const) {
        for (const period of ["7d", "30d", "all"] as const) {
          expect(await stats.leaderboardPage(metric, period, 50, TOP), `${metric} ${period}`).toEqual({ rows: [], total: 0, you: null });
        }
      }
      expect((await stats.playerSums(TOP, "all")).netWei).toBe(7n * TEL);
      expect(await other.query("select 1 from hands")).toHaveLength(1);
      expect(await other.query("select 1 from player_hand_facts")).toHaveLength(2);
      await stats.ingestHand(blindWon("after", TOP, LOSER, TEL), "chain");
      expect((await stats.leaderboardPage("net", "all", 50, TOP)).you).toMatchObject({ hands: 1, netWei: TEL.toString() });
      expect((await stats.playerSums(TOP, "all")).hands).toBe(2);
    } finally {
      await other.close();
    }
  });

  it("runs the reset's migration over stored hands and leaves them in place", async () => {
    const dir = await mkdtemp(join(tmpdir(), "tp-migrations-"));
    const old = createDb("pglite:memory");
    try {
      const all = fileURLToPath(new URL("../migrations", import.meta.url));
      for (const name of await readdir(all)) if (name < "010") await copyFile(join(all, name), join(dir, name));
      await migrate(old, dir);
      await playersRepo(old).createProfile(TOP, "Topper", "US");
      await old.query("insert into hands (hand_id, table_id, ended_at, big_blind_wei, source) values ('old', 't', now(), 2, 'chain')");
      await old.query(
        `insert into player_hand_facts (hand_id, address, ended_at, vpip, pfr, three_bet_opp, three_bet, cbet_opp, cbet,
           agg_postflop, calls_postflop, saw_flop, went_to_showdown, won_at_showdown, won_when_saw_flop, net_wei, net_centi_bb)
         values ('old', $1, now(), false, false, false, false, false, false, 0, 0, false, false, false, false, 5, 250)`,
        [TOP],
      );
      expect(await migrate(old)).toEqual(["010_leaderboard_reset.sql", "011_table_chat.sql", "012_table_events.sql", "013_tournament_entrants.sql"]);
      expect(await statsRepo(old, new Set()).playerSums(TOP, "all")).toMatchObject({ hands: 1, netWei: 5n });
      expect(await old.query("select people_net_wei, people_net_centi_bb, with_people from player_hand_facts")).toEqual([
        { people_net_wei: null, people_net_centi_bb: null, with_people: null },
      ]);
      expect((await statsRepo(old, new Set()).leaderboardPage("net", "all", 50, TOP)).total).toBe(0);
    } finally {
      await old.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("counts no row without people figures: a former bot's, or one stored by the older server", async () => {
    const other = await freshDb();
    try {
      const BOT = addr(9);
      const players = playersRepo(other);
      await players.createProfile(TOP, "Topper", "US");
      await players.createProfile(BOT, "Former_Bot", "US");
      await statsRepo(other, new Set([BOT])).ingestHand(blindWon("with-bot", TOP, BOT, TEL), "chain");
      await other.query("insert into hands (hand_id, table_id, ended_at, big_blind_wei, source) values ('old', 't', now(), 2, 'chain')");
      await other.query(
        `insert into player_hand_facts (hand_id, address, ended_at, vpip, pfr, three_bet_opp, three_bet, cbet_opp, cbet,
           agg_postflop, calls_postflop, saw_flop, went_to_showdown, won_at_showdown, won_when_saw_flop, net_wei, net_centi_bb)
         values ('old', $1, now(), false, false, false, false, false, false, 0, 0, false, false, false, false, 5, 250)`,
        [TOP],
      );
      // The bot is off HOUSE_BOTS now.
      const page = await statsRepo(other, new Set()).leaderboardPage("hands", "all", 50, BOT);
      expect(page.rows.map((r) => [r.username, r.hands])).toEqual([["Topper", 1]]);
      expect(page.you).toBeNull();
    } finally {
      await other.close();
    }
  });

  it("says since when the leaderboard counts, with rows only", async () => {
    const other = await freshDb();
    try {
      await other.query("update leaderboard_reset set since = '2026-12-26T12:00:00Z'");
      const stats = statsRepo(other, new Set());
      expect((await stats.leaderboardPage("net", "all", 50, null)).since).toBeUndefined();
      await playersRepo(other).createProfile(TOP, "Topper", "US");
      await stats.ingestHand(blindWon("h", TOP, LOSER, TEL, new Date("2026-12-27T00:00:00Z")), "chain");
      expect((await stats.leaderboardPage("net", "all", 50, null)).since).toBe("2026-12-26T12:00:00.000Z");
      await other.query("update leaderboard_reset set since = '-infinity'");
      expect((await stats.leaderboardPage("net", "all", 50, null)).since).toBeUndefined();
    } finally {
      await other.close();
    }
  });

  it("counts hands with a bot, but none of its chips, and never lists it", async () => {
    const other = await freshDb();
    try {
      const BOT = addr(9);
      const stats = statsRepo(other, new Set([BOT]));
      const players = playersRepo(other);
      await players.createProfile(TOP, "Topper", "US");
      await players.createProfile(LOSER, "Lower", "JP");
      await players.createProfile(BOT, "House_Bot", "US");
      await stats.ingestHand(blindWon("people", TOP, LOSER, TEL), "chain");
      await stats.ingestHand(blindWon("from-bot", TOP, BOT, 50n * TEL), "chain");
      await stats.ingestHand(blindWon("to-bot", BOT, LOSER, 20n * TEL), "chain");
      for (const period of ["7d", "30d", "all"] as const) {
        const net = await stats.leaderboardPage("net", period, 50, TOP);
        expect(net.rows.map((r) => [r.username, r.hands, r.netWei])).toEqual([["Topper", 2, TEL.toString()], ["Lower", 2, (-TEL).toString()]]);
        expect(net.total).toBe(2);
        expect(net.you).toMatchObject({ netWei: TEL.toString(), bot: false });
        expect((await stats.leaderboardPage("hands", period, 50, BOT)).you).toBeNull();
      }
      // The profile's own numbers keep every chip.
      expect((await stats.playerSums(TOP, "all")).netWei).toBe(51n * TEL);
    } finally {
      await other.close();
    }
  });

  it("counts only hands with another person towards the BB/100 minimum", async () => {
    const other = await freshDb();
    try {
      const BOT = addr(9);
      const stats = statsRepo(other, new Set([BOT]));
      const players = playersRepo(other);
      await players.createProfile(TOP, "Topper", "US");
      await players.createProfile(LOSER, "Lower", "JP");
      for (let i = 0; i < MIN_HANDS_FOR_WINRATE - 1; i++) await stats.ingestHand(blindWon(`p-${i}`, TOP, LOSER, TEL), "chain");
      await stats.ingestHand(blindWon("bot", TOP, BOT, TEL), "chain");
      expect(await stats.leaderboardPage("bb100", "all", 50, TOP)).toEqual({ rows: [], total: 0, you: null });
      expect((await stats.leaderboardPage("hands", "all", 50, TOP)).you).toMatchObject({ hands: MIN_HANDS_FOR_WINRATE, bb100: null });
      await stats.ingestHand(blindWon("last", TOP, LOSER, TEL), "chain");
      expect((await stats.leaderboardPage("bb100", "all", 50, TOP)).you).toMatchObject({ rank: 1, hands: MIN_HANDS_FOR_WINRATE + 1, bb100: 50 });
    } finally {
      await other.close();
    }
  });

  it("applies the BB/100 minimum to the total and to the caller's own rank, inside the period", async () => {
    const other = await freshDb();
    try {
      // The hand of 10 days ago counts here: the reset is moved before it.
      await other.query("update leaderboard_reset set since = '-infinity'");
      const stats = statsRepo(other, new Set());
      const players = playersRepo(other);
      await players.createProfile(TOP, "Topper", "US");
      await players.createProfile(LOSER, "Lower", "JP");
      await players.createProfile(TIE_A, "Amy", "NL");
      for (let i = 0; i < MIN_HANDS_FOR_WINRATE; i++) {
        // One hand is outside the 7 days, so the week holds one hand too few.
        const endedAt = new Date(Date.now() - (i === 0 ? 10 * DAY_MS : 0));
        await stats.ingestHand(blindWon(`bb-${i}`, TOP, LOSER, TEL, endedAt), "chain");
      }
      await stats.ingestHand(blindWon("few", TIE_A, TOP, TEL), "chain");
      const all = await stats.leaderboardPage("bb100", "all", 1, LOSER);
      expect(all.rows.map((r) => r.username)).toEqual(["Topper"]);
      expect(all.total).toBe(2);
      expect(all.you).toMatchObject({ rank: 2, username: "Lower", bb100: -50 });
      expect((await stats.leaderboardPage("net", "all", 50, TIE_A)).you).toMatchObject({ hands: 1, bb100: null });
      expect((await stats.leaderboardPage("bb100", "all", 50, TIE_A)).you).toBeNull();
      // Topper reaches the minimum again through the extra hand; Lower is one short this week.
      expect(await stats.leaderboardPage("bb100", "7d", 50, LOSER)).toMatchObject({ total: 1, you: null });
    } finally {
      await other.close();
    }
  });
});
