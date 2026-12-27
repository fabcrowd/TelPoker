import type { HandActionView, HandResultView } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDb } from "../../src/db";
import type { Db } from "../../src/db/types";
import { playersRepo } from "../../src/repos/players";
import { statsRepo } from "../../src/repos/stats";
import { extractFacts } from "../../src/stats/facts";
import { createRng, generateHand } from "../../src/stats/synthetic";
import { HandRecorder, toHandRecord, type HandStore } from "../../src/table/handRecorder";
import type { SettledHand, SettledHandSink } from "../../src/table/types";
import { addr, freshDb } from "../helpers";
import { FakeLedger } from "./fakeLedger";
import { folder, setup, shover, until, type PlayerSpec, type Scenario, type SetupOptions } from "./harness";

// Every showdown ties while `ties.on` is set: the only way to be sure of a split pot with random player seeds.
const ties = vi.hoisted(() => ({ on: false }));
vi.mock("@telcoinpoker/shared", async (original) => {
  const actual = await original<typeof import("@telcoinpoker/shared")>();
  return { ...actual, rank7: (cards: number[]) => (ties.on ? 1 : actual.rank7(cards)) };
});

const SCOPE = "2017:0xledger";
/** One hand, then a pause that only the stop ends. */
const ONE_HAND: SetupOptions = { handGapMs: 60_000 };

interface LogLine {
  obj: object;
  msg: string;
}
function memoryLog(): { lines: LogLine[]; log: { warn(obj: object, msg: string): void; error(obj: object, msg: string): void } } {
  const lines: LogLine[] = [];
  const add = (obj: object, msg: string): void => void lines.push({ obj, msg });
  return { lines, log: { warn: add, error: add } };
}

const action = (seq: number, seat: number, street: number, kind: HandActionView["kind"], amount: number, to: number): HandActionView => ({
  seq, seat, street, kind, amount: String(amount), to: String(to),
});

/** Heads-up: seat 0 shoves 300 into seat 1's 100, seat 1 calls all in and wins 200; 200 comes back uncalled. */
const coveredShove = (handId = "7"): SettledHand => ({
  handId,
  table: 1,
  endedAt: new Date(),
  bigBlind: 10n,
  boardCount: 5,
  seats: [
    { seat: 0, owner: addr(0xabc), committed: 300n, payout: 200n, folded: false },
    { seat: 1, owner: addr(0xdef), committed: 100n, payout: 200n, folded: false },
  ],
  actions: [
    action(-2, 0, 0, "smallBlind", 5, 5),
    action(-1, 1, 0, "bigBlind", 10, 10),
    action(0, 0, 0, "allIn", 295, 300),
    action(1, 1, 0, "allIn", 90, 100),
  ],
  rake: 0n,
  uncalled: 200n,
});

let db: Db;
let current: Scenario | null = null;
beforeEach(async () => {
  db = await freshDb();
});
afterEach(async () => {
  ties.on = false;
  if (current !== null) await current.loop.stop();
  current = null;
  await db.close();
});

async function play(specs: PlayerSpec[], options: SetupOptions, sink?: SettledHandSink): Promise<{ s: Scenario; recorder: HandRecorder; lines: LogLine[] }> {
  const { lines, log } = memoryLog();
  const recorder = new HandRecorder({ store: statsRepo(db, new Set()), scope: SCOPE, logger: log, retryDelaysMs: [1, 1] });
  const s = (current = setup(specs, options, new FakeLedger(), log, sink ?? recorder));
  for (const p of s.players) await playersRepo(db).createProfile(p.address, p.name, "US");
  await s.loop.start();
  return { s, recorder, lines };
}

/** What the database says each player of the hand won must be exactly what the result paid them. */
async function expectNetMatches(s: Scenario, result: HandResultView): Promise<void> {
  let sum = 0n;
  for (const seat of result.seats) {
    const player = s.players.find((p) => p.spec.seat === seat.seat);
    const sums = await statsRepo(db, new Set()).playerSums(player?.address as string, "all");
    expect(sums.hands).toBe(1);
    expect(sums.netWei).toBe(BigInt(seat.payout) - BigInt(seat.committed));
    sum += sums.netWei;
  }
  expect(sum).toBe(-BigInt(result.rake));
}

async function oneHand(specs: PlayerSpec[], options: SetupOptions = {}): Promise<{ s: Scenario; result: HandResultView }> {
  const { s, recorder, lines } = await play(specs, { ...ONE_HAND, ...options });
  await until(() => s.sink.results().length >= 1, "the hand");
  await s.loop.stop();
  expect(await recorder.flush(2_000)).toBe(true);
  expect(lines).toEqual([]);
  const result = s.sink.results()[0] as HandResultView;
  await expectNetMatches(s, result);
  return { s, result };
}

describe("recording what the table played", () => {
  it("records a showdown; the hand fee is not part of net", async () => {
    const { s, result } = await oneHand([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n }, { seat: 2, stack: 500n }], { config: { handFee: 3n } });
    expect(result.handFeeTotal).toBe("9");
    expect(BigInt(result.rake)).toBeGreaterThan(0n);
    const sums = await Promise.all(s.players.map((p) => statsRepo(db, new Set()).playerSums(p.address, "all")));
    expect(sums.map((x) => [x.sawFlop, x.wentToShowdown, x.pfr])).toEqual([[1, 1, 0], [1, 1, 0], [1, 1, 0]]);
    expect(sums.reduce((n, x) => n + x.wonAtShowdown, 0)).toBeGreaterThanOrEqual(1);
    // The button and the small blind call before the flop; the big blind only checks its option.
    expect(sums.map((x) => x.vpip).sort()).toEqual([0, 1, 1]);
  });

  it("records a hand won by a fold, with no flop and no showdown", async () => {
    const { s, result } = await oneHand([{ seat: 0, stack: 500n, strategy: folder }, { seat: 1, stack: 500n, strategy: folder }]);
    expect(result.board).toEqual([]);
    for (const p of s.players) {
      expect(await statsRepo(db, new Set()).playerSums(p.address, "all")).toMatchObject({ vpip: 0, sawFlop: 0, wentToShowdown: 0, wonAtShowdown: 0 });
    }
  });

  it("records a split pot", async () => {
    ties.on = true;
    const { s, result } = await oneHand([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n }]);
    expect(result.pots?.[0]?.winners).toHaveLength(2);
    for (const p of s.players) expect((await statsRepo(db, new Set()).playerSums(p.address, "all")).wonAtShowdown).toBe(1);
  });

  it("records a side-pot hand; chips that nobody called are not winnings", async () => {
    const { s, result } = await oneHand([
      { seat: 0, stack: 100n, strategy: shover },
      { seat: 1, stack: 300n, strategy: shover },
      { seat: 2, stack: 1_000n, strategy: shover },
    ]);
    expect(result.pots).toHaveLength(2);
    expect(result.uncalled).toBe("700");
    for (const p of s.players) {
      const won = (result.pots ?? []).some((pot) => pot.winners.some((w) => w.seat === p.spec.seat));
      expect((await statsRepo(db, new Set()).playerSums(p.address, "all")).wonAtShowdown).toBe(won ? 1 : 0);
    }
  });

  it("writes nothing for a voided hand", async () => {
    const { s, recorder } = await play([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n, silentSeed: true }], { seedWaitMs: 30, config: { seedTimeout: 1 } });
    await until(() => s.sink.results().some((r) => r.voided), "the void");
    await s.loop.stop();
    expect(await recorder.flush(2_000)).toBe(true);
    expect(await db.query("select 1 from hands")).toHaveLength(0);
  });

  it("keeps each player's own cards, the board, the settle transaction and the rake", async () => {
    const { s, result } = await oneHand([{ seat: 0, stack: 500n, strategy: shover }, { seat: 1, stack: 500n, strategy: shover }]);
    const [row] = await db.query<{ board: string; settle_tx_hash: string; rake_wei: string }>(
      "select board, settle_tx_hash, rake_wei::text as rake_wei from hands",
    );
    expect(result.board).toHaveLength(5);
    expect(row?.board).toBe(result.board.join(","));
    expect(row?.settle_tx_hash).toMatch(/^0x[0-9a-f]+$/i);
    expect(row?.rake_wei).toBe(result.rake);
    for (const seat of result.seats) {
      const player = s.players.find((p) => p.spec.seat === seat.seat);
      const facts = await db.query("select hole_cards from player_hand_facts where address = $1", [player?.address.toLowerCase()]);
      expect(facts).toEqual([{ hole_cards: seat.hole?.join(",") }]);
    }
  });

  it("keeps the cards of a hand that was folded before the flop, with an empty board", async () => {
    await oneHand([{ seat: 0, stack: 500n, strategy: folder }, { seat: 1, stack: 500n, strategy: folder }]);
    expect(await db.query("select board from hands")).toEqual([{ board: "" }]);
    expect(await db.query("select 1 from player_hand_facts where hole_cards ~ '^[0-9]+,[0-9]+$'")).toHaveLength(2);
  });

  it("logs no cards when a write fails or hangs", async () => {
    const hand = {
      ...coveredShove("91"),
      board: [40, 41, 42, 43, 44],
      settleTxHash: `0x${"b".repeat(64)}`,
      holes: new Map<number, readonly [number, number]>([[0, [45, 46]], [1, [47, 48]]]),
    };
    const stores: HandStore[] = [
      { ingestHand: () => Promise.reject(new Error("connection refused")) },
      { ingestHand: () => new Promise<boolean>(() => undefined) },
    ];
    for (const store of stores) {
      const { lines, log } = memoryLog();
      const recorder = new HandRecorder({ store, scope: SCOPE, logger: log, retryDelaysMs: [1], attemptLimitMs: 20 });
      recorder.record(hand);
      expect(await recorder.flush(2_000)).toBe(true);
      expect(lines.length).toBeGreaterThan(0);
      const keys = new Set(lines.flatMap((line) => Object.keys(line.obj)));
      expect([...keys].filter((key) => !["table", "handId", "attempt", "limitMs", "reason"].includes(key))).toEqual([]);
      expect(JSON.stringify(lines)).not.toMatch(/4[0-8],4|bbbb/);
    }
  });

  it("hands over a hand only after its result is published, with its cards, and never when settle failed", async () => {
    const seen: { published: boolean; hand: SettledHand }[] = [];
    const sink: SettledHandSink = {
      record: (hand) => void seen.push({ hand, published: current?.sink.results().some((r) => r.handId === hand.handId) === true }),
    };
    const { s } = await play([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n }], {}, sink);
    await until(() => seen.length >= 1, "a recorded hand");
    const before = s.sink.results().length;
    s.ledger.core.failNext.add("settle");
    await until(() => s.loop.status === "halted", "the halt");
    expect(seen.every((x) => x.published)).toBe(true);
    expect(seen.length).toBeGreaterThanOrEqual(before);
    expect(seen).toHaveLength(s.sink.results().length);
    expect(Object.keys(seen[0]?.hand ?? {}).sort()).toEqual(["actions", "bigBlind", "board", "boardCount", "endedAt", "handId", "holes", "rake", "seats", "settleTxHash", "table", "uncalled"]);
    expect(Object.keys(seen[0]?.hand.seats[0] ?? {}).sort()).toEqual(["committed", "folded", "owner", "payout", "seat"]);
  });

  it("the leaderboard shows the players of three recorded hands with their hands and net", async () => {
    const { s, recorder } = await play([{ seat: 0, stack: 5_000n }, { seat: 1, stack: 5_000n }], {});
    await until(() => s.sink.results().length >= 3, "three hands");
    await s.loop.stop();
    expect(await recorder.flush(2_000)).toBe(true);
    const results = s.sink.results();
    // A hand's time comes in whole seconds, so these can lie a moment before the migration's reset.
    await db.query("update leaderboard_reset set since = '-infinity'");
    const rows = await statsRepo(db, new Set()).leaderboard("net", "all", 50);
    expect(rows.map((r) => r.username).sort()).toEqual(["alice", "bob"]);
    for (const p of s.players) {
      const mine = results.flatMap((r) => r.seats.filter((x) => x.seat === p.spec.seat));
      const net = mine.reduce((sum, x) => sum + BigInt(x.payout) - BigInt(x.committed), 0n);
      expect(rows.find((r) => r.username === p.name)).toMatchObject({ hands: results.length, netWei: net.toString() });
    }
  });
});

describe("a store that fails never holds the table", () => {
  const never: HandStore = { ingestHand: () => new Promise<boolean>(() => undefined) };
  const refuses: HandStore = { ingestHand: () => Promise.reject(new Error("connection refused")) };

  it.each([["fails", refuses], ["hangs", never]] as const)("plays on when it %s", async (_name, store) => {
    const { log } = memoryLog();
    const recorder = new HandRecorder({ store, scope: SCOPE, logger: log, retryDelaysMs: [1] });
    const { s } = await play([{ seat: 0, stack: 5_000n }, { seat: 1, stack: 5_000n }], {}, recorder);
    await until(() => s.sink.results().length >= 3, "three hands");
    await s.loop.stop();
    expect(s.loop.status).toBe("stopped");
    await recorder.flush(20);
  });

  it("retries a bounded number of times, then logs the hand id once", async () => {
    const { lines, log } = memoryLog();
    const ingestHand = vi.fn(refuses.ingestHand);
    const recorder = new HandRecorder({ store: { ingestHand }, scope: SCOPE, logger: log, retryDelaysMs: [1, 1] });
    recorder.record(coveredShove("41"));
    await until(() => lines.length > 0, "the log line");
    expect(ingestHand).toHaveBeenCalledTimes(3);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.obj).toMatchObject({ handId: "41", reason: "connection refused" });
  });

  it("records the hand when a retry succeeds", async () => {
    const { lines, log } = memoryLog();
    const real = statsRepo(db, new Set());
    let failures = 2;
    const store: HandStore = { ingestHand: (h, source) => (failures-- > 0 ? refuses.ingestHand(h, source) : real.ingestHand(h, source)) };
    const recorder = new HandRecorder({ store, scope: SCOPE, logger: log, retryDelaysMs: [1, 1] });
    recorder.record(coveredShove());
    await until(() => failures < 0, "the retry");
    expect(await recorder.flush(2_000)).toBe(true);
    expect(await db.query("select 1 from hands")).toHaveLength(1);
    expect(lines).toEqual([]);
  });

  it("gives up on a write that hangs, retries it, and stores the hands behind it", async () => {
    const { lines, log } = memoryLog();
    const real = statsRepo(db, new Set());
    let calls = 0;
    const store: HandStore = { ingestHand: (h, source) => (++calls === 1 ? never.ingestHand(h, source) : real.ingestHand(h, source)) };
    const recorder = new HandRecorder({ store, scope: SCOPE, logger: log, retryDelaysMs: [1], attemptLimitMs: 500 });
    for (const id of ["71", "72", "73"]) recorder.record(coveredShove(id));
    expect(await recorder.flush(4_000)).toBe(true);
    expect(await db.query("select hand_id from hands order by hand_id")).toEqual(["71", "72", "73"].map((id) => ({ hand_id: `${SCOPE}:${id}` })));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ obj: { table: 1, handId: "71", attempt: 1 }, msg: "writing a hand to the statistics timed out" });
  });

  it("counts a hand once when the attempt that timed out finishes after all, before or after its retry", async () => {
    const real = statsRepo(db, new Set());
    for (const [id, lateFirst] of [["81", true], ["82", false]] as const) {
      const { log } = memoryLog();
      let finishLate = (): void => undefined;
      let late: Promise<boolean> | undefined;
      let calls = 0;
      const store: HandStore = {
        ingestHand: async (h, source) => {
          if (++calls === 1) {
            late = new Promise<void>((resolve) => (finishLate = resolve)).then(() => real.ingestHand(h, source));
            return late;
          }
          if (lateFirst) {
            finishLate();
            await new Promise((resolve) => setImmediate(resolve));
          }
          return real.ingestHand(h, source);
        },
      };
      const recorder = new HandRecorder({ store, scope: SCOPE, logger: log, retryDelaysMs: [1, 1], attemptLimitMs: 500 });
      recorder.record(coveredShove(id));
      expect(await recorder.flush(4_000)).toBe(true);
      finishLate();
      expect(await late).toBe(lateFirst);
    }
    expect((await real.playerSums(addr(0xabc), "all")).hands).toBe(2);
    expect(await db.query("select 1 from player_hand_facts")).toHaveLength(4);
  });

  it("a flush cuts a long retry wait short, and gives up at its limit naming the hands", async () => {
    const waiting = memoryLog();
    let calls = 0;
    const once: HandStore = { ingestHand: () => (++calls === 1 ? Promise.reject(new Error("blip")) : Promise.resolve(true)) };
    const slow = new HandRecorder({ store: once, scope: SCOPE, logger: waiting.log, retryDelaysMs: [60_000] });
    slow.record(coveredShove());
    await until(() => calls === 1, "the first attempt");
    expect(await slow.flush(2_000)).toBe(true);
    expect(calls).toBe(2);

    const hung = memoryLog();
    const stuck = new HandRecorder({ store: never, scope: SCOPE, logger: hung.log });
    stuck.record(coveredShove("51"));
    stuck.record(coveredShove("52"));
    expect(await stuck.flush(20)).toBe(false);
    expect(hung.lines).toHaveLength(1);
    expect(hung.lines[0]?.obj).toMatchObject({ handIds: ["51", "52"] });
  });

  it("logs once when the database has no stats tables", async () => {
    const empty = createDb("pglite:memory");
    try {
      const { lines, log } = memoryLog();
      const recorder = new HandRecorder({ store: statsRepo(empty, new Set()), scope: SCOPE, logger: log, retryDelaysMs: [60_000] });
      recorder.record(coveredShove("61"));
      recorder.record(coveredShove("62"));
      expect(await recorder.flush(5_000)).toBe(true);
      expect(lines).toHaveLength(1);
      expect(lines[0]?.obj).toMatchObject({ handId: "61" });
    } finally {
      await empty.close();
    }
  });
});

describe("the hand record", () => {
  it("records the same hand once, also after a restart, and keeps another deployment's hand of the same id apart", async () => {
    const { log } = memoryLog();
    const store = statsRepo(db, new Set());
    for (const scope of [SCOPE, SCOPE, "2017:0xother"]) {
      const recorder = new HandRecorder({ store, scope, logger: log });
      recorder.record(coveredShove());
      recorder.record(coveredShove());
      expect(await recorder.flush(2_000)).toBe(true);
    }
    expect(await db.query("select 1 from hands")).toHaveLength(2);
    expect((await store.playerSums(addr(0xabc), "all")).hands).toBe(2);
  });

  it("reads an all-in as a raise or a call by the bet it faced, and takes the uncalled part out of both sides", () => {
    const record = toHandRecord(coveredShove(), SCOPE);
    expect(record.actions.map((a) => [a.type, a.amountWei, a.allIn === true])).toEqual([
      ["postSmallBlind", 5n, false],
      ["postBigBlind", 10n, false],
      ["raise", 95n, true],
      ["call", 90n, true],
    ]);
    const [shoved, called] = extractFacts(record);
    expect(shoved).toMatchObject({ pfr: true, vpip: true, sawFlop: true, wentToShowdown: true, wonAtShowdown: false, wonWhenSawFlop: false, netWei: -100n, netCentiBb: -1000n });
    expect(called).toMatchObject({ pfr: false, vpip: true, threeBetOpp: true, threeBet: false, wonAtShowdown: true, netWei: 100n });
  });

  it("reads streets, bets and timeout folds, and an uncalled part larger than the last action", () => {
    const flopBet = toHandRecord(
      {
        ...coveredShove(),
        boardCount: 3,
        seats: [
          { seat: 0, owner: addr(1), committed: 40n, payout: 60n, folded: false },
          { seat: 1, owner: addr(2), committed: 20n, payout: 0n, folded: true },
        ],
        actions: [
          action(-2, 0, 0, "smallBlind", 5, 5),
          action(-1, 1, 0, "bigBlind", 10, 10),
          action(0, 0, 0, "raise", 15, 20),
          action(1, 1, 0, "call", 10, 20),
          action(2, 1, 1, "check", 0, 0),
          action(3, 0, 1, "allIn", 20, 20),
          action(4, 1, 1, "timeoutFold", 0, 0),
        ],
        uncalled: 20n,
      },
      SCOPE,
    );
    expect(flopBet.lastStreetDealt).toBe("flop");
    expect(flopBet.showdownSeats).toEqual([]);
    expect(flopBet.actions.slice(-3).map((a) => [a.street, a.type])).toEqual([["flop", "check"], ["flop", "bet"], ["flop", "fold"]]);
    expect(extractFacts(flopBet)[0]).toMatchObject({ cbetOpp: true, cbet: true, aggPostflop: 1, wentToShowdown: false, wonWhenSawFlop: true, netWei: 20n });

    // The big blind is all in for 4; the small blind still calls up to the full 10, and 6 come back.
    const shortBlind = toHandRecord(
      {
        ...coveredShove(),
        seats: [
          { seat: 0, owner: addr(1), committed: 10n, payout: 6n, folded: false },
          { seat: 1, owner: addr(2), committed: 4n, payout: 8n, folded: false },
        ],
        actions: [action(-2, 0, 0, "smallBlind", 5, 5), action(-1, 1, 0, "bigBlind", 4, 4), action(0, 0, 0, "call", 5, 10)],
        uncalled: 6n,
      },
      SCOPE,
    );
    expect(shortBlind.actions.map((a) => a.amountWei)).toEqual([4n, 4n, 0n]);
    expect(extractFacts(shortBlind).map((f) => f.netWei)).toEqual([-4n, 4n]);
  });

  it("never marks real hands as sample data, and still says so when seeded hands are present", async () => {
    const { log } = memoryLog();
    const store = statsRepo(db, new Set());
    const recorder = new HandRecorder({ store, scope: SCOPE, logger: log });
    recorder.record(coveredShove());
    expect(await recorder.flush(2_000)).toBe(true);
    expect(await store.hasSampleData()).toBe(false);
    await store.ingestHand(generateHand(createRng(1), { handId: "seed-1", tableId: "t", endedAt: new Date(), bigBlindWei: 10n, players: [addr(1), addr(2)] }), "seed");
    expect(await store.hasSampleData()).toBe(true);
  });
});
