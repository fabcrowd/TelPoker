import { MIN_HANDS_FOR_WINRATE } from "@telcoinpoker/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/types";
import { playersRepo } from "../src/repos/players";
import { statsRepo } from "../src/repos/stats";
import { extractFacts } from "../src/stats/facts";
import { addFacts, emptySums, toPlayerStats } from "../src/stats/ratios";
import { createRng, generateHand } from "../src/stats/synthetic";
import type { HandRecord, StatSums } from "../src/stats/types";
import { HandRecordError } from "../src/stats/validate";
import { addr, freshDb } from "./helpers";

const BB = 10n ** 18n;
const DAY = 24 * 60 * 60 * 1000;

describe("stats repo (PGlite)", () => {
  let db: Db;
  let stats: ReturnType<typeof statsRepo>;
  const hands: HandRecord[] = [];
  const rng = createRng(7);
  const PLAYERS = [1, 2, 3, 4].map(addr);

  beforeAll(async () => {
    db = await freshDb();
    stats = statsRepo(db, new Set());
    for (let i = 0; i < 120; i++) {
      const hand = generateHand(rng, {
        handId: `h${i}`,
        tableId: "t1",
        endedAt: new Date(Date.now() - i * 1000),
        bigBlindWei: BB * BigInt(1 + (i % 3)),
        players: PLAYERS.slice(0, 2 + (i % 3)),
      });
      hands.push(hand);
      await stats.ingestHand(hand, "seed");
    }
  });
  afterAll(() => db.close());

  const expected = (address: string): StatSums =>
    hands.flatMap(extractFacts).filter((f) => f.player === address).reduce(addFacts, emptySums());

  it("matches the in-TypeScript aggregation exactly for every player", async () => {
    for (const p of PLAYERS) {
      const sums = await stats.playerSums(p, "all");
      expect(sums).toEqual(expected(p));
      expect(await stats.playerStats(p, "all")).toEqual(toPlayerStats(expected(p)));
    }
  });

  it("conserves chips: sum of net plus rake is zero", async () => {
    const net = (await Promise.all(PLAYERS.map((p) => stats.playerSums(p, "all")))).reduce((s, x) => s + x.netWei, 0n);
    const rake = hands.reduce((s, h) => s + h.rakeWei, 0n);
    expect(net + rake).toBe(0n);
  });

  it("is idempotent on hand_id", async () => {
    const before = await stats.playerSums(PLAYERS[0] as string, "all");
    expect(await stats.ingestHand(hands[0] as HandRecord, "seed")).toBe(false);
    expect(await stats.playerSums(PLAYERS[0] as string, "all")).toEqual(before);
  });

  it("rejects a hand that does not conserve chips and stores nothing", async () => {
    const bad = { ...(hands[0] as HandRecord), handId: "bad", rakeWei: 12345n };
    await expect(stats.ingestHand(bad, "seed")).rejects.toBeInstanceOf(HandRecordError);
    expect(await db.query("select 1 from hands where hand_id = 'bad'")).toHaveLength(0);
  });

  it("round-trips an amount above 2^53 wei exactly", async () => {
    const huge = 123_456_789_012_345_678_901n; // ~123 TEL, far beyond 2^53
    const hand: HandRecord = {
      handId: "huge",
      tableId: "t2",
      endedAt: new Date(),
      bigBlindWei: 2n * huge,
      lastStreetDealt: "preflop",
      seats: [
        { seat: 0, player: addr(11) },
        { seat: 1, player: addr(12) },
      ],
      actions: [
        { street: "preflop", seat: 0, type: "postSmallBlind", amountWei: huge },
        { street: "preflop", seat: 1, type: "postBigBlind", amountWei: 2n * huge },
        { street: "preflop", seat: 0, type: "fold", amountWei: 0n },
      ],
      showdownSeats: [],
      results: [
        { seat: 0, committedWei: huge, collectedWei: 0n },
        { seat: 1, committedWei: 2n * huge, collectedWei: 3n * huge },
      ],
      rakeWei: 0n,
    };
    await stats.ingestHand(hand, "seed");
    expect(huge > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect((await stats.playerSums(addr(11), "all")).netWei).toBe(-huge);
    expect((await stats.playerSums(addr(12), "all")).netWei).toBe(huge);
  });

  it("filters by period", async () => {
    const day = (n: number): Date => new Date(Date.now() - n * DAY);
    const who = addr(21);
    const mk = (id: string, endedAt: Date): HandRecord =>
      generateHand(createRng(3), { handId: id, tableId: "t3", endedAt, bigBlindWei: BB, players: [who, addr(22)] });
    await stats.ingestHand(mk("old-10", day(10)), "seed");
    await stats.ingestHand(mk("old-40", day(40)), "seed");
    await stats.ingestHand(mk("new-1", day(1)), "seed");
    expect((await stats.playerSums(who, "7d")).hands).toBe(1);
    expect((await stats.playerSums(who, "30d")).hands).toBe(2);
    expect((await stats.playerSums(who, "all")).hands).toBe(3);
  });

  it("reports sample data only for seed hands", async () => {
    expect(await stats.hasSampleData()).toBe(true);
    const other = await freshDb();
    try {
      const chain = statsRepo(other, new Set());
      expect(await chain.hasSampleData()).toBe(false);
      await chain.ingestHand(hands[0] as HandRecord, "chain");
      expect(await chain.hasSampleData()).toBe(false);
    } finally {
      await other.close();
    }
  });

  it("reports a player's sample data only for that player's own seed hands", async () => {
    const real = addr(31), opponent = addr(32);
    const hand = generateHand(createRng(9), { handId: "real-1", tableId: "t4", endedAt: new Date(), bigBlindWei: BB, players: [real, opponent] });
    await stats.ingestHand(hand, "chain");
    expect(await stats.hasPlayerSampleData(real)).toBe(false);
    expect(await stats.hasPlayerSampleData(PLAYERS[0] as string)).toBe(true);
    const lettered = addr(0xa11ce);
    const seeded = generateHand(createRng(13), { handId: "seed-letters", tableId: "t5", endedAt: new Date(), bigBlindWei: BB, players: [lettered, opponent] });
    await stats.ingestHand(seeded, "seed");
    expect(await stats.hasPlayerSampleData(`0x${lettered.slice(2).toUpperCase()}`)).toBe(true);
    expect(await stats.hasPlayerSampleData(`0x${(PLAYERS[0] as string).slice(2).toUpperCase()}`)).toBe(true);
    expect(await stats.hasSampleData()).toBe(true);
  });
});

describe("leaderboard (PGlite)", () => {
  let db: Db;
  let stats: ReturnType<typeof statsRepo>;
  const A = addr(101), B = addr(102), HIDDEN = addr(103), STAFF = addr(104), NOPROFILE = addr(105), RARE = addr(106);
  const ALL = [A, B, HIDDEN, STAFF, NOPROFILE];

  beforeAll(async () => {
    db = await freshDb();
    // These hands end up to some minutes before the migration ran, so the reset is moved before them.
    await db.query("update leaderboard_reset set since = '-infinity'");
    stats = statsRepo(db, new Set());
    const profiles = playersRepo(db);
    await profiles.createProfile(A, "Alpha_A", "US");
    await profiles.createProfile(B, "Bravo_B", "GB");
    await profiles.createProfile(HIDDEN, "Hidden_H", "FR");
    await profiles.createProfile(STAFF, "Excluded_X", "DE");
    await profiles.createProfile(RARE, "Rare_R", "JP");
    await profiles.updateProfile(HIDDEN, { showOnLeaderboards: false });
    await db.query("update players set excluded_reason = 'staff' where address = $1", [STAFF]);
    const rng = createRng(11);
    for (let i = 0; i < MIN_HANDS_FOR_WINRATE + 20; i++) {
      await stats.ingestHand(
        generateHand(rng, { handId: `lb${i}`, tableId: "t", endedAt: new Date(Date.now() - i * 1000), bigBlindWei: BB, players: ALL }),
        "seed",
      );
    }
    // RARE plays far fewer hands than the bb100 minimum.
    for (let i = 0; i < 5; i++) {
      await stats.ingestHand(
        generateHand(rng, { handId: `rare${i}`, tableId: "t", endedAt: new Date(), bigBlindWei: BB, players: [RARE, A] }),
        "seed",
      );
    }
  });
  afterAll(() => db.close());

  it("lists only visible players with a profile and no exclusion", async () => {
    const rows = await stats.leaderboard("hands", "all", 50);
    expect(rows.map((r) => r.username).sort()).toEqual(["Alpha_A", "Bravo_B", "Rare_R"]);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it("ranks net by summed wei descending", async () => {
    const rows = await stats.leaderboard("net", "all", 50);
    const nets = rows.map((r) => BigInt(r.netWei));
    expect(nets).toEqual([...nets].sort((x, y) => (x < y ? 1 : x > y ? -1 : 0)));
    const a = await stats.playerSums(A, "all");
    expect(rows.find((r) => r.username === "Alpha_A")?.netWei).toBe(a.netWei.toString());
  });

  it("applies the bb100 minimum and orders by bb100", async () => {
    const rows = await stats.leaderboard("bb100", "all", 50);
    expect(rows.map((r) => r.username)).not.toContain("Rare_R");
    expect(rows.every((r) => r.hands >= MIN_HANDS_FOR_WINRATE)).toBe(true);
    const values = rows.map((r) => r.bb100 as number);
    expect(values).toEqual([...values].sort((x, y) => y - x));
  });

  it("orders hands descending and honours the limit", async () => {
    const rows = await stats.leaderboard("hands", "all", 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.username).toBe("Alpha_A");
  });
});
