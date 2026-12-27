// The pure decisions of a house bot: when to sit and leave, what to deposit and buy in, which names to try.
import { validateUsername, type PublicSeatView, type PublicTableState } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  absentSince,
  botSeat,
  buyInAmount,
  fundingPlan,
  IDLE_LEAVE_MS,
  nameCandidates,
  retryDelayMs,
  shouldLeave,
  shouldSit,
  START_STAGGER_MS,
  startStaggered,
  stopStep,
  viewTable,
} from "../../src/bot/rules";

const ME = "bot_ada";
const BOTS = new Set([ME, "bot_lin"]);

const seat = (n: number, username: string, over: Partial<PublicSeatView> = {}): PublicSeatView => ({
  seat: n, username, country: "US", stack: "100", leaving: false, inHand: false, folded: false, allIn: false, streetBet: "0", committed: "0", bot: false, ...over,
});

const state = (over: Partial<PublicTableState> = {}): PublicTableState => ({
  table: 1,
  status: "idle",
  haltReason: null,
  rules: { smallBlind: "1", bigBlind: "2", minBuyIn: "80", maxBuyIn: "400", maxSeats: 3, rakeBps: 0, rakeCap: "0", actionSeconds: 15 },
  houseBots: 1,
  seats: [],
  pending: [],
  hand: null,
  lastResult: null,
  handsPlayed: 0,
  ...over,
});

const view = (over: Partial<PublicTableState>) => viewTable(state(over), ME, BOTS);
const meSeated = (over: Partial<PublicSeatView> = {}) => seat(1, ME, { bot: true, ...over });

describe("sit rule", () => {
  it("does not sit at an empty table, or next to bots only", () => {
    expect(shouldSit(view({}))).toBe(false);
    expect(shouldSit(view({ seats: [seat(0, "carl", { bot: true }), seat(2, "bot_lin")] }))).toBe(false);
    expect(shouldSit(view({ pending: [{ id: "1", kind: "buyIn", username: "bot_lin", seat: 0, amount: "80", bot: true }] }))).toBe(false);
  });

  it("does not take another process's bot, waiting for a seat, for a visitor", () => {
    expect(shouldSit(view({ pending: [{ id: "1", kind: "buyIn", username: "carl", seat: 0, amount: "80", bot: true }] }))).toBe(false);
  });

  it("sits when a visitor is seated or waiting for a seat", () => {
    expect(shouldSit(view({ seats: [seat(0, "alice")] }))).toBe(true);
    expect(shouldSit(view({ pending: [{ id: "1", kind: "buyIn", username: "alice", seat: 0, amount: "80", bot: false }] }))).toBe(true);
  });

  it("offers only seats that are neither taken nor asked for", () => {
    const v = view({ seats: [seat(0, "alice")], pending: [{ id: "1", kind: "buyIn", username: "bob", seat: 2, amount: "80", bot: false }] });
    expect(v.freeSeats).toEqual([1]);
  });

  const held = (username: string, n = 0) => [{ seat: n, username, untilMs: 1 }];

  it("does not offer a held seat", () => {
    expect(view({ seats: [seat(1, "alice")], holds: held("dan", 0) }).freeSeats).toEqual([2]);
  });

  it("counts a person a seat is held for as a visitor, so a bot stays", () => {
    expect(view({ holds: held("dan") }).visitorPresent).toBe(true);
    expect(view({ holds: held("bot_lin") }).visitorPresent).toBe(false);
    expect(view({}).visitorPresent).toBe(false);
  });

  it.each([
    ["it is already seated", { seats: [seat(0, "alice"), meSeated()] }],
    ["its buy-in is pending", { seats: [seat(0, "alice")], pending: [{ id: "1", kind: "buyIn" as const, username: ME, seat: 1, amount: "80", bot: true }] }],
    ["no seat is free", { seats: [seat(0, "alice"), seat(1, "bob"), seat(2, "carol")] }],
    ["the table is halted", { seats: [seat(0, "alice")], status: "halted" as const }],
    ["the table is stopped", { seats: [seat(0, "alice")], status: "stopped" as const }],
    ["the server labels no bot at this table", { seats: [seat(0, "alice")], houseBots: 0 }],
  ])("does not sit when %s", (_name, over) => {
    expect(shouldSit(view(over))).toBe(false);
  });
});

describe("leave rule", () => {
  const alone = view({ seats: [meSeated()] });

  it("starts its clock when the last visitor goes and stops it when one is back", () => {
    expect(absentSince(null, false, 10)).toBe(10);
    expect(absentSince(10, false, 500)).toBe(10);
    expect(absentSince(10, true, 500)).toBeNull();
  });

  it("leaves after the idle time and not before", () => {
    expect(IDLE_LEAVE_MS).toBe(30_000);
    expect(shouldLeave(alone, 1_000, 1_000 + IDLE_LEAVE_MS - 1, IDLE_LEAVE_MS)).toBe(false);
    expect(shouldLeave(alone, 1_000, 1_000 + IDLE_LEAVE_MS, IDLE_LEAVE_MS)).toBe(true);
    expect(shouldLeave(alone, null, 10 ** 9, IDLE_LEAVE_MS)).toBe(false);
  });

  it.each([
    ["a hand is in play for it", view({ seats: [meSeated({ inHand: true })] })],
    ["it is already leaving", view({ seats: [meSeated({ leaving: true })] })],
    ["its leave is pending", view({ seats: [meSeated()], pending: [{ id: "1", kind: "leave", username: ME, seat: 1, amount: null, bot: true }] })],
    ["it has no seat", view({})],
  ])("does not leave while %s", (_name, v) => {
    expect(shouldLeave(v, 0, 10 ** 9, IDLE_LEAVE_MS)).toBe(false);
  });

  it("leaves at once a seat the server does not label as a bot", () => {
    const unlabeled = view({ seats: [seat(0, "alice"), meSeated({ bot: false })] });
    expect(shouldLeave(unlabeled, null, 0, IDLE_LEAVE_MS)).toBe(true);
  });

  const withFee = (stack: string, handFee: string | undefined, over: Partial<PublicTableState> = {}) =>
    view({ rules: { ...state().rules, handFee }, seats: [seat(0, "alice"), meSeated({ stack })], ...over });

  it("leaves at once a seat whose stack can no longer pay the hand fee", () => {
    expect(shouldLeave(withFee("5", "5"), null, 0, IDLE_LEAVE_MS)).toBe(true);
    expect(shouldLeave(withFee("1", "5"), null, 0, IDLE_LEAVE_MS)).toBe(true);
  });

  it.each([
    ["its stack is one wei over the hand fee", withFee("6", "5")],
    ["its stack is zero, which the contract frees itself", withFee("0", "5")],
    ["the table states no hand fee", withFee("1", undefined)],
    ["its short stack has a request of its own pending", withFee("5", "5", { pending: [{ id: "1", kind: "leave", username: ME, seat: 1, amount: null, bot: true }] })],
  ])("stays while %s", (_name, v) => {
    expect(shouldLeave(v, null, 0, IDLE_LEAVE_MS)).toBe(false);
  });

  it("on a stop, waits out a hand and a pending request, then leaves, then is done", () => {
    expect(stopStep(view({ seats: [meSeated({ inHand: true })] }))).toBe("wait");
    expect(stopStep(view({ pending: [{ id: "1", kind: "buyIn", username: ME, seat: 1, amount: "80", bot: true }] }))).toBe("wait");
    expect(stopStep(view({ seats: [meSeated({ leaving: true })] }))).toBe("wait");
    expect(stopStep(alone)).toBe("leave");
    expect(stopStep(view({ seats: [seat(0, "alice")] }))).toBe("done");
  });
});

describe("money", () => {
  it("buys in for the middle of the range, or all of a smaller lobby balance", () => {
    expect(buyInAmount(1_000n, 80n, 400n)).toBe(240n);
    expect(buyInAmount(240n, 80n, 400n)).toBe(240n);
    expect(buyInAmount(100n, 80n, 400n)).toBe(100n);
    expect(buyInAmount(80n, 80n, 400n)).toBe(80n);
    expect(buyInAmount(79n, 80n, 400n)).toBeNull();
    // Wei beyond a double's precision stay exact.
    expect(buyInAmount(10n ** 30n, 10n ** 18n + 1n, 4n * 10n ** 18n + 1n)).toBe(25n * 10n ** 17n + 1n);
  });

  const plan = (lobby: bigint, wallet: bigint) => fundingPlan({ lobby, wallet, gasReserve: 10n, minBuyIn: 80n, maxBuyIn: 400n });

  it("leaves a lobby balance of at least one buy-in alone", () => {
    expect(plan(240n, 10_000n)).toEqual({ deposit: 0n, missing: 0n, canSit: true });
  });

  it("tops a low lobby balance up to three buy-ins", () => {
    expect(plan(100n, 10_000n)).toEqual({ deposit: 620n, missing: 0n, canSit: true });
  });

  it("deposits what the wallet can spare and names what is missing", () => {
    expect(plan(0n, 110n)).toEqual({ deposit: 100n, missing: 620n, canSit: true });
    expect(plan(0n, 50n)).toEqual({ deposit: 40n, missing: 680n, canSit: false });
    expect(plan(0n, 5n)).toEqual({ deposit: 0n, missing: 720n, canSit: false });
  });
});

describe("names and retries", () => {
  it("offers obvious bot names that pass the rules, each bot starting elsewhere", () => {
    const first = nameCandidates(0);
    expect(first[0]).toBe("bot_ada");
    expect(nameCandidates(1)[0]).toBe("bot_lin");
    expect(first).toContain("bot_ada2");
    for (const name of first) {
      expect(name.startsWith("bot_"), name).toBe(true);
      expect(validateUsername(name).ok, name).toBe(true);
    }
    expect(new Set(first).size).toBe(first.length);
  });

  it("waits longer after each failure, never under a second and never over thirty", () => {
    expect([0, 1, 2, 10, 1_000].map(retryDelayMs)).toEqual([1_000, 2_000, 4_000, 30_000, 30_000]);
  });
});

describe("the number of bots the players want", () => {
  const visitor = seat(0, "alice");
  const bots = (wanted: number, seats: number[] = [], max = 5) => ({ max, wanted, seats });
  const buyIn = (username: string, n: number) => ({ id: username, kind: "buyIn" as const, username, seat: n, amount: "80", bot: true });
  const six = { ...state().rules, maxSeats: 6 };

  it("sits while the bots seated and buying in are fewer than that", () => {
    const table = { rules: six, houseBots: 2, bots: bots(2) };
    expect(shouldSit(view({ ...table, seats: [visitor] }))).toBe(true);
    expect(shouldSit(view({ ...table, seats: [visitor, seat(2, "bot_lin", { bot: true })] }))).toBe(true);
  });

  it.each([
    ["two are seated", { seats: [visitor, seat(2, "bot_lin", { bot: true }), seat(3, "carl", { bot: true })] }],
    ["one is seated and one is buying in", { seats: [visitor, seat(2, "bot_lin", { bot: true })], pending: [buyIn("carl", 3)] }],
    ["two are buying in", { seats: [visitor], pending: [buyIn("bot_lin", 2), buyIn("carl", 3)] }],
  ])("does not sit once %s of the two wanted", (_name, over) => {
    expect(shouldSit(view({ rules: six, houseBots: 2, bots: bots(2), ...over }))).toBe(false);
  });

  it("does not count a voted-out bot, which itself does not sit again", () => {
    const table = { rules: six, houseBots: 2, bots: bots(2), seats: [visitor, seat(2, "bot_lin", { bot: true }), seat(3, "carl", { bot: true, votedOut: true })] };
    expect(shouldSit(view(table))).toBe(true);
    expect(shouldSit(viewTable(state(table), "carl", new Set(["carl", "bot_lin"])))).toBe(false);
  });

  it("still labels bots when none is wanted, and does not sit", () => {
    const v = view({ seats: [visitor], houseBots: 0, bots: bots(0) });
    expect(v.labels).toBe(true);
    expect(shouldSit(v)).toBe(false);
  });

  it("labels no bot at a players-only table", () => {
    expect(view({ seats: [visitor], houseBots: 0, bots: bots(0, [], 0) }).labels).toBe(false);
  });

  it("takes a free kept seat first, and otherwise chooses by its number", () => {
    const table = { rules: six, houseBots: 2, seats: [visitor] };
    expect([0, 1, 7].map((i) => botSeat(view({ ...table, bots: bots(2, [4]) }), i))).toEqual([4, 4, 4]);
    expect([0, 1, 7].map((i) => botSeat(view({ ...table, bots: bots(2) }), i))).toEqual([1, 2, 3]);
    // A kept seat that is taken is passed over.
    expect(botSeat(view({ ...table, bots: bots(2, [0]) }), 1)).toBe(2);
  });

  it("behaves as before against a server that states no number", () => {
    const v = view({ rules: six, houseBots: 1, seats: [visitor, seat(2, "bot_lin", { bot: true }), seat(3, "carl", { bot: true })] });
    expect(shouldSit(v)).toBe(true);
    expect(botSeat(v, 1)).toBe(4);
  });
});

describe("the start of many bots", () => {
  afterEach(() => vi.useRealTimers());

  const bots = (starts: number[], count: number) => {
    const began = Date.now();
    return Array.from({ length: count }, () => ({ start: () => void starts.push(Date.now() - began) }));
  };

  it("starts twenty so that no minute has more than 9 sign-ins, the last after 133 s", () => {
    vi.useFakeTimers();
    const at: number[] = [];
    startStaggered(bots(at, 20));
    vi.advanceTimersByTime(19 * START_STAGGER_MS);
    expect(at).toEqual(Array.from({ length: 20 }, (_, i) => i * 7_000));
    for (const t of at) expect(at.filter((u) => u >= t && u < t + 60_000).length).toBeLessThanOrEqual(9);
  });

  it("starts none of those still waiting once it is cancelled", () => {
    vi.useFakeTimers();
    const at: number[] = [];
    const cancel = startStaggered(bots(at, 20));
    vi.advanceTimersByTime(START_STAGGER_MS);
    cancel();
    vi.advanceTimersByTime(19 * START_STAGGER_MS);
    expect(at).toEqual([0, 7_000]);
  });
});

describe("a bot the players voted out", () => {
  const votes = (botsOut: string[]) => ({ open: null, last: null, blinds: "open" as const, nextBlinds: null, botsOut });

  it("does not sit again, and other bots still do", () => {
    const visitor = { seats: [seat(0, "alice")] };
    expect(shouldSit(view({ ...visitor, votes: votes(["bot_lin"]) }))).toBe(true);
    expect(shouldSit(view({ ...visitor, votes: votes([ME]) }))).toBe(false);
  });
});

describe("a table with a scheduled event", () => {
  const event = {
    id: 1, table: 1, kind: "open" as const, name: "Friday", startsAtMs: 10_000, closesAtMs: 5_000, createdAtMs: 0, startedAtMs: null,
    finishedAtMs: null, calledOffAtMs: null, callOffReason: null, levelMinutes: null, minPlayers: null, winner: null, results: [],
  };
  const sits = (now: number, over = {}): boolean => shouldSit(viewTable(state({ seats: [seat(0, "alice")], event: { ...event, ...over } }), ME, BOTS, now));

  it("gets no bot while it takes no new players", () => {
    expect([sits(4_999), sits(5_000), sits(9_999), sits(10_000)]).toEqual([true, false, false, true]);
  });

  it("gets no bot at any time of a tournament", () => {
    const tournament = { kind: "tournament" as const, startsAtMs: 2_000_000, closesAtMs: 0 };
    expect([sits(0, tournament), sits(1_999_000, tournament), sits(2_000_000, { ...tournament, startedAtMs: 2_000_000 })]).toEqual([false, false, false]);
    expect(sits(0, { ...tournament, finishedAtMs: 1 })).toBe(true);
  });
});
