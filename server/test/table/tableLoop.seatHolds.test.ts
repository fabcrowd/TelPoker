// A player who runs out of chips keeps the seat for a minute: the contract has freed it, the table service holds it.
import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SeatHolds } from "../../src/table/seatHolds";
import { DEFAULT_LOOP_OPTIONS } from "../../src/table/types";
import { folder, setup, shover, until, type PlayerSpec, type Scenario, type SetupOptions, type TestPlayer } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  await current?.loop.stop();
  current = null;
});

const SIG = `0x${"11".repeat(65)}` as const;
const HELD = "That seat is held for its player for a minute.";
const player = (s: Scenario, i: number): TestPlayer => s.players[i] as TestPlayer;
const stranger = (): Address => privateKeyToAccount(generatePrivateKey()).address;
const holds = (s: Scenario) => s.loop.state().holds ?? [];
const inADayS = (): number => Math.floor(Date.now() / 1000) + 3600;
const buyIn = (s: Scenario, owner: Address, seat: number) =>
  s.loop.requestBuyIn(owner, { type: "buyIn", table: 1, seat, amount: "500", nonce: "1", deadline: inADayS(), signature: SIG });
const removedNotices = (s: Scenario, i: number) => player(s, i).inbox.filter((m) => m.type === "error" && m.code === "REMOVED");
const shovers: PlayerSpec[] = [{ seat: 0, stack: 500n, strategy: shover }, { seat: 1, stack: 500n, strategy: shover }];

/** Two players who push all they have, until one of them is out. The winner is then alone, so no further hand opens. */
async function bust(options: SetupOptions = {}): Promise<{ s: Scenario; loser: number; seat: number }> {
  const s = (current = setup(shovers, options));
  await s.loop.start();
  await until(() => s.ledger.core.seats.size === 1, "a bust", 20_000);
  const seat = s.ledger.core.seats.has(0) ? 1 : 0;
  await until(() => !s.loop.state().seats.some((x) => x.seat === seat), "the free seat to be shown");
  return { s, loser: seat, seat };
}

/** The two who shove, and two named players without a seat. */
function shoversAndTwo(): Scenario {
  const s = (current = setup([...shovers, { seat: 2, stack: 500n }, { seat: 3, stack: 500n }]));
  s.ledger.core.seats.delete(2);
  s.ledger.core.seats.delete(3);
  return s;
}

/**
 * In the settle that empties a seat, before the loop hears of it: another player's buy-in is relayed, which reloads the
 * seats, and `then` runs.
 */
function reloadAfterSettle(s: Scenario, then: (busted: number) => Promise<void> = async () => undefined): number[] {
  const done: number[] = [];
  const settle = s.ledger.settle.bind(s.ledger);
  s.ledger.settle = async (handId, seed) => {
    const result = await settle(handId, seed);
    const busted = [0, 1].find((n) => !s.ledger.core.seats.has(n));
    if (busted === undefined || done.length > 0) return result;
    // Offline, so that no further hand opens behind the test's back.
    player(s, 2).online = false;
    expect(await buyIn(s, player(s, 2).address, 3)).toEqual({ ok: true });
    await until(() => s.loop.state().pending.length === 0 && !s.loop.state().seats.some((x) => x.seat === busted), "the reload");
    await then(busted);
    done.push(busted);
    return result;
  };
  return done;
}

describe("a seat that lost every chip", () => {
  it("is held for a minute for its player, and shown so", async () => {
    expect(DEFAULT_LOOP_OPTIONS.seatHoldMs).toBe(60_000);
    const before = Date.now();
    const { s, loser, seat } = await bust();
    const [hold] = holds(s);
    expect(holds(s)).toEqual([{ seat, username: player(s, loser).name, untilMs: hold?.untilMs }]);
    expect(hold?.untilMs).toBeGreaterThanOrEqual(before + 60_000);
    expect(hold?.untilMs).toBeLessThanOrEqual(Date.now() + 60_000);
    expect(s.sink.lastState().holds).toEqual(holds(s));
  }, 25_000);

  it("is refused to another player, and given back to its own, which ends the hold", async () => {
    const { s, loser, seat } = await bust();
    // Kept offline, so that no hand opens and busts it again before the test has looked.
    player(s, loser).online = false;
    // The hold is checked before "you already have a seat", so the other player is told about the hold.
    expect(await buyIn(s, player(s, 1 - loser).address, seat)).toMatchObject({ ok: false, message: HELD });
    expect(await buyIn(s, player(s, loser).address, seat)).toEqual({ ok: true });
    await until(() => s.loop.state().seats.length === 2 && holds(s).length === 0, "the seat to be taken again");
  }, 25_000);

  it("is released by its player only", async () => {
    const { s, loser } = await bust();
    s.loop.releaseSeat(stranger());
    expect(holds(s)).toHaveLength(1);
    expect(s.loop.releaseSeat(player(s, loser).address)).toEqual({ ok: true });
    expect(holds(s)).toEqual([]);
    expect(s.sink.lastState().holds).toEqual([]);
  }, 25_000);

  it("is let go when the time is over, and the state is published", async () => {
    const { s } = await bust({ seatHoldMs: 300 });
    await until(() => (s.sink.lastState().holds ?? []).length === 0 && s.sink.publicLog.some((m) => m.type === "state" && (m.state.holds ?? []).length > 0), "the hold to end", 2_000);
    expect(holds(s)).toEqual([]);
  }, 25_000);

  it("is not held once the table has stopped", async () => {
    const { s } = await bust();
    await s.loop.stop();
    expect(holds(s)).toEqual([]);
  }, 25_000);

  it("does not stop the next hand of the others", async () => {
    // The other two only fold, so only one of the two who shove can ever run out.
    const s = (current = setup([...shovers, { seat: 2, stack: 2_000n, strategy: folder }, { seat: 3, stack: 2_000n, strategy: folder }]));
    await s.loop.start();
    await until(() => holds(s).length === 1, "a bust", 30_000);
    const hands = s.ledger.core.hands.size;
    await until(() => s.ledger.core.hands.size > hands, "the next hand");
    expect(s.loop.status).not.toBe("halted");
  }, 35_000);

  it("is not held for a player who asked to leave during the hand", async () => {
    const s = (current = setup(shovers));
    const deal = s.ledger.startAndDeal.bind(s.ledger);
    s.ledger.startAndDeal = async (hand) => {
      for (const p of s.players) await s.loop.requestLeave(p.address, { type: "leave", table: 1, nonce: "1", deadline: inADayS(), signature: SIG });
      return deal(hand);
    };
    await s.loop.start();
    await until(() => s.sink.results().length === 1 && s.loop.state().seats.length === 0, "both seats to be free", 20_000);
    expect(holds(s)).toEqual([]);
  }, 25_000);

  it("is not held after a wallet leave during the hand, then losing everything", async () => {
    const s = (current = setup(shovers));
    const deal = s.ledger.startAndDeal.bind(s.ledger);
    s.ledger.startAndDeal = async (hand) => {
      for (const seat of [0, 1]) s.ledger.externalLeave(seat);
      return deal(hand);
    };
    await s.loop.start();
    await until(() => s.sink.results().length === 1 && s.loop.state().seats.length === 0, "both seats to be free", 20_000);
    expect(holds(s)).toEqual([]);
  }, 25_000);

  it("is not held after a relayed leave and a reload between the settle and the hold", async () => {
    const s = shoversAndTwo();
    // Both are all in by the run-out, so leaving now no longer folds them.
    const deal = s.ledger.dealStreets.bind(s.ledger);
    s.ledger.dealStreets = async (handId, streets) => {
      for (const p of [player(s, 0), player(s, 1)]) await s.loop.requestLeave(p.address, { type: "leave", table: 1, nonce: "1", deadline: inADayS(), signature: SIG });
      await until(() => s.loop.state().pending.length === 0 && s.loop.state().seats.every((x) => x.leaving), "the leaves to be included and read");
      return deal(handId, streets);
    };
    const reloads = reloadAfterSettle(s);
    await s.loop.start();
    await until(() => reloads.length === 1 && s.sink.results().length === 1, "the hand to end", 20_000);
    expect(holds(s)).toEqual([]);
  }, 25_000);

  it("is not held when the chain cannot say whether the player was leaving, and the hand settles", async () => {
    const s = (current = setup(shovers));
    let asked = 0;
    s.ledger.seatOf = () => {
      asked += 1;
      return Promise.reject(new Error("fetch failed"));
    };
    await s.loop.start();
    await until(() => s.ledger.core.seats.size === 1 && s.loop.state().seats.length === 1, "a bust", 20_000);
    expect(asked).toBeGreaterThan(0);
    expect(holds(s)).toEqual([]);
    expect(s.loop.status).not.toBe("halted");
  }, 25_000);

  it("is not held when the chain never answers, and the hand's result does not wait for it", async () => {
    const s = (current = setup(shovers, { seatReadLimitMs: 100 }));
    let asked = 0;
    s.ledger.seatOf = () => {
      asked += 1;
      return new Promise(() => undefined);
    };
    await s.loop.start();
    await until(() => s.ledger.core.seats.size === 1 && s.loop.state().seats.length === 1, "a bust and its result", 4_000);
    expect(asked).toBeGreaterThan(0);
    expect(s.sink.results().length).toBeGreaterThan(0);
    expect(holds(s)).toEqual([]);
    expect(s.loop.status).not.toBe("halted");
  }, 25_000);

  it("stays held when its player's buy-in reverts", async () => {
    const { s, loser, seat } = await bust();
    player(s, loser).online = false;
    s.ledger.core.failNext.add("buyIn");
    expect(await buyIn(s, player(s, loser).address, seat)).toEqual({ ok: true });
    await until(() => s.loop.state().pending.length === 0, "the refusal");
    expect(holds(s)).toHaveLength(1);
    expect(await buyIn(s, player(s, 1 - loser).address, seat)).toMatchObject({ ok: false, message: HELD });
  }, 25_000);

  it("is not open to another buy-in while the hand that emptied it is still open here", async () => {
    const s = shoversAndTwo();
    const replies: unknown[] = [];
    let busted = -1;
    const reloads = reloadAfterSettle(s, async (seat) => {
      busted = seat;
      replies.push(await buyIn(s, player(s, 3).address, seat));
    });
    await s.loop.start();
    await until(() => reloads.length === 1 && holds(s).length === 1, "a bust and its hold", 20_000);
    expect(replies).toEqual([expect.objectContaining({ ok: false, message: "That seat is taken." })]);
    s.loop.releaseSeat(player(s, busted).address);
    expect(await buyIn(s, player(s, 3).address, busted)).toEqual({ ok: true });
  }, 25_000);

  it("is not held for a house bot", async () => {
    const owners = new Set<string>();
    const s = (current = setup(shovers, { houseBots: owners }));
    for (const p of s.players) owners.add(p.address.toLowerCase());
    await s.loop.start();
    await until(() => s.ledger.core.seats.size === 1 && s.loop.state().seats.length === 1, "a bust", 20_000);
    expect(holds(s)).toEqual([]);
  }, 25_000);
});

describe("a stack too short to be dealt in", () => {
  const short: PlayerSpec[] = [{ seat: 0, stack: 500n }, { seat: 1, stack: 500n }, { seat: 2, stack: 10n }];

  it("goes to the lobby between hands, without a notice, and the seat is held", async () => {
    const s = (current = setup(short, { config: { handFee: 10n } }));
    await s.loop.start();
    await until(() => !s.ledger.core.seats.has(2) && holds(s).length === 1, "the removal and the hold");
    expect(holds(s)[0]).toMatchObject({ seat: 2, username: "carol" });
    expect(s.ledger.core.lobby.get(player(s, 2).address.toLowerCase())).toBe(10n);
    expect(removedNotices(s, 2)).toEqual([]);
    expect(await buyIn(s, player(s, 0).address, 2)).toMatchObject({ ok: false, message: HELD });
  });

  it("is not held when it was given up before the removal, and the loop goes on", async () => {
    const s = (current = setup(short, { config: { handFee: 10n } }));
    const remove = s.ledger.removeSeat.bind(s.ledger);
    let refused = 0;
    s.ledger.removeSeat = (table, seat) => {
      refused += 1;
      s.ledger.externalLeave(seat);
      return remove(table, seat);
    };
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "a hand");
    expect(refused).toBe(1);
    expect(holds(s)).toEqual([]);
    expect(s.loop.status).not.toBe("halted");
  });

  it("is left alone when it is a house bot's", async () => {
    const owners = new Set<string>();
    const s = (current = setup(short, { config: { handFee: 10n }, houseBots: owners }));
    owners.add(player(s, 2).address.toLowerCase());
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "a hand");
    expect(s.ledger.core.seats.has(2)).toBe(true);
    expect(holds(s)).toEqual([]);
  });
});

describe("a seat the server takes back for another reason", () => {
  it("is not held for an offline player", async () => {
    const s = (current = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n }], { offlineGraceMs: 100 }));
    player(s, 1).online = false;
    await s.loop.start();
    await until(() => !s.ledger.core.seats.has(1), "the removal");
    expect(holds(s)).toEqual([]);
  });

  it("is not held for a player removed for timing out", async () => {
    const s = (current = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n, silentAction: true }, { seat: 2, stack: 500n }], { config: { actTimeout: 1 } }));
    await s.loop.start();
    await until(() => !s.ledger.core.seats.has(1), "the removal", 40_000);
    await until(() => !s.loop.state().seats.some((x) => x.seat === 1), "the free seat to be shown");
    expect(removedNotices(s, 1)).toHaveLength(1);
    expect(holds(s)).toEqual([]);
  }, 45_000);
});

describe("SeatHolds", () => {
  const A: Address = "0x00000000000000000000000000000000000000f1";
  const B: Address = "0x00000000000000000000000000000000000000f2";
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const make = () => {
    const changed = vi.fn();
    return { changed, held: new SeatHolds({ ms: 60_000, now: Date.now, changed }) };
  };

  it("blocks everyone but the owner until the time is over, then says so once", () => {
    const { held, changed } = make();
    held.add(2, A, "alice");
    expect(held.blocks(2, B)).toBe(true);
    expect(held.blocks(2, A)).toBe(false);
    expect(held.blocks(1, B)).toBe(false);
    vi.advanceTimersByTime(59_999);
    expect(held.view()).toHaveLength(1);
    expect(changed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(held.view()).toEqual([]);
    expect(held.blocks(2, B)).toBe(false);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("leaves no timer behind after a release, a new hold of the same player or a clear", () => {
    const { held, changed } = make();
    held.add(2, A, "alice");
    held.add(1, A, "alice");
    expect(held.view().map((h) => h.seat)).toEqual([1]);
    held.release(B);
    expect(changed).not.toHaveBeenCalled();
    held.release(A);
    expect(changed).toHaveBeenCalledTimes(1);
    held.add(1, A, "alice");
    held.clear();
    expect(vi.getTimerCount()).toBe(0);
  });
});
