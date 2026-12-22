// A timeout sent by someone else, and RPC nodes that answer with an old state: neither may halt a healthy table.
import { Phase } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it } from "vitest";
import type { HandStatus } from "../../src/table/types";
import { setup, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop(0);
  current = null;
});

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const silent = (n: number): { seat: number; stack: bigint; silentAction: true }[] =>
  Array.from({ length: n }, (_, seat) => ({ seat, stack: 500n, silentAction: true as const }));
const count = (s: Scenario, kind: string): number => s.ledger.core.sent.filter((k) => k === kind).length;
const onTheClock = (s: Scenario): Promise<void> => until(() => s.sink.publicLog.length > 0 && s.sink.lastState().hand?.turn != null, "a seat on the clock");
const expectHealthy = (s: Scenario): void => {
  expect(s.sink.lastState().haltReason).toBeNull();
  expect(s.ledger.core.halted).toBeNull();
  expect(s.loop.status).not.toBe("halted");
};

/** The server's timeout is on its way (its re-read passed) when `foreign` is mined ahead of it. */
async function overtakeTimeout(s: Scenario, foreign: () => void): Promise<void> {
  const real = s.ledger.timeout.bind(s.ledger);
  let sent = false;
  s.ledger.timeout = (id) => {
    if (!sent) foreign();
    sent = true;
    return real(id);
  };
  await until(() => sent, "the server's own timeout", 6_000);
}

describe("someone else's timeout mined ahead of the server's", () => {
  it("heads-up: the hand is over for the server's call (BadPhase), and the table settles it and goes on", async () => {
    const s = (current = setup(silent(2), { config: { actTimeout: 1 } }));
    await s.loop.start();
    await onTheClock(s);
    const id = s.ledger.core.openHandId;
    await overtakeTimeout(s, () => s.ledger.externalTimeout(id));
    await until(() => s.ledger.core.hands.get(id)?.done === Phase.Settled || s.loop.status === "halted", "the hand to settle");
    expectHealthy(s);
    expect(s.ledger.core.acted.get(id)).toHaveLength(1);
    await until(() => s.ledger.core.hands.size >= 2, "the next hand");
  }, 20_000);

  it("ending a street: the table resyncs and deals the next street", async () => {
    // Seat 0 calls and seat 1, silent, holds the option: a timeout checks it and ends the preflop street.
    const s = (current = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n, silentAction: true }], { config: { actTimeout: 1 } }));
    await s.loop.start();
    await until(() => s.sink.lastState().hand?.turn?.seat === 1, "the silent seat's option");
    const id = s.ledger.core.openHandId;
    await overtakeTimeout(s, () => {
      s.ledger.externalTimeout(id);
      expect(s.ledger.core.hands.get(id)?.engine.phase).toBe(Phase.AwaitDeal);
    });
    await until(() => (s.ledger.core.hands.get(id)?.posted.length ?? 0) >= 3 || s.loop.status === "halted", "the flop");
    expectHealthy(s);
  }, 20_000);

  it("keeps reading while the node's logs lag behind the step it was refused for", async () => {
    const s = (current = setup(silent(2), { config: { actTimeout: 1 } }));
    await s.loop.start();
    await onTheClock(s);
    const id = s.ledger.core.openHandId;
    const real = s.ledger.readActed.bind(s.ledger);
    let reads = 0;
    s.ledger.readActed = async (hand, from) => (++reads <= 2 ? [] : real(hand, from));
    await overtakeTimeout(s, () => s.ledger.externalTimeout(id));
    await until(() => s.ledger.core.hands.get(id)?.done === Phase.Settled || s.loop.status === "halted", "the hand to settle");
    expectHealthy(s);
    expect(reads).toBeGreaterThan(2);
  }, 20_000);
});

/** The first status read that `matches` is answered with `stale` instead: one lagging RPC node. */
function staleOnce(s: Scenario, matches: (v: HandStatus) => boolean, stale: (v: HandStatus) => HandStatus): () => boolean {
  const real = s.ledger.handStatus.bind(s.ledger);
  let done = false;
  s.ledger.handStatus = async (id) => {
    const v = await real(id);
    if (done || !matches(v)) return v;
    done = true;
    return stale(v);
  };
  return () => done;
}

describe("one stale status read", () => {
  it("at the start of a turn does not halt: the newer lastProgress is adopted and the timeout is not sent early", async () => {
    const s = (current = setup(silent(2), { config: { actTimeout: 2 } }));
    s.ledger.blockTimes = false; // the turn then starts from a status read, not from the receipt's block
    const answered = staleOnce(s, (v) => v.phase === Phase.Betting, (v) => ({ ...v, lastProgress: v.lastProgress - 1 }));
    await s.loop.start();
    await until(() => s.ledger.core.openHandId !== 0n, "a hand");
    const id = s.ledger.core.openHandId;
    await until(() => (s.ledger.core.acted.get(id)?.length ?? 0) >= 1 || s.loop.status === "halted", "the timeout");
    expect(answered()).toBe(true);
    expectHealthy(s);
    expect(count(s, "timeout")).toBe(1); // sent once, when due: an early one would have been refused and sent again
  }, 20_000);

  it("at the due time does not halt: the timeout still goes out", async () => {
    const s = (current = setup(silent(2), { config: { actTimeout: 1 } }));
    await s.loop.start();
    await onTheClock(s);
    const id = s.ledger.core.openHandId;
    staleOnce(s, () => true, (v) => ({ ...v, phase: Phase.AwaitDeal, actorSeat: null, lastProgress: v.lastProgress - 1 }));
    await until(() => (s.ledger.core.acted.get(id)?.length ?? 0) >= 1 || s.loop.status === "halted", "the timeout");
    expectHealthy(s);
  }, 20_000);

  it("right after openHand, from a node that does not know the hand yet, does not void early", async () => {
    const s = (current = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n, silentSeed: true }], { seedWaitMs: 50, config: { seedTimeout: 2 } }));
    staleOnce(s, (v) => v.phase === Phase.Opened, () => ({ phase: Phase.None, lastProgress: 0, actorSeat: null }));
    await s.loop.start();
    await until(() => s.ledger.core.voids.length >= 1 || s.loop.status === "halted", "the void");
    expectHealthy(s);
    expect(count(s, "voidHand")).toBe(1);
  }, 20_000);
});

describe("the base of the turn clock", () => {
  it("is the block of the step before it: no status read is made while turns are played in time", async () => {
    const s = (current = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n }], { handGapMs: 5_000 }));
    let reads = 0;
    const real = s.ledger.handStatus.bind(s.ledger);
    s.ledger.handStatus = (id) => {
      reads += 1;
      return real(id);
    };
    const bases = new Set<string>();
    const realAct = s.ledger.act.bind(s.ledger);
    s.ledger.act = (call) => {
      const id = s.ledger.core.openHandId;
      bases.add(`${s.sink.lastState().hand?.lastProgress === s.ledger.core.hands.get(id)?.lastProgress}`);
      return realAct(call);
    };
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "a hand");
    expect(reads).toBe(0);
    expect([...bases]).toEqual(["true"]);
  });
});

describe("one stale table read", () => {
  it("right after settle, with the stacks of before it, is read again and is no divergence", async () => {
    const s = (current = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n }], { handGapMs: 5_000 }));
    const real = s.ledger.loadTable.bind(s.ledger);
    let stale = 0;
    const realSettle = s.ledger.settle.bind(s.ledger);
    s.ledger.settle = async (id, seed) => {
      const old = await real();
      const done = await realSettle(id, seed);
      s.ledger.loadTable = () => (++stale === 1 ? Promise.resolve(old) : real());
      return done;
    };
    await s.loop.start();
    await until(() => s.sink.results().length >= 1 || s.loop.status === "halted", "the first hand");
    expectHealthy(s);
    expect(stale).toBeGreaterThan(1);
  });

  it("still halts when the stacks stay different", async () => {
    const s = (current = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n }], { tooEarlyRetryMs: 5 }));
    const real = s.ledger.loadTable.bind(s.ledger);
    const realSettle = s.ledger.settle.bind(s.ledger);
    s.ledger.settle = async (id, seed) => {
      const done = await realSettle(id, seed);
      s.ledger.loadTable = async () => {
        const v = await real();
        return { ...v, seats: v.seats.map((x) => ({ ...x, stack: x.stack + 1n })) };
      };
      return done;
    };
    await s.loop.start();
    await until(() => s.loop.status === "halted", "the halt");
    expect(s.sink.lastState().haltReason).toContain("on the chain but");
  });

  /** A table whose reads still name a hand as open although it is voided: `staleReads` times, then the truth. */
  const restartedOn = (staleReads: number): Scenario => {
    const s = (current = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n }], { tooEarlyRetryMs: 5 }));
    const real = s.ledger.loadTable.bind(s.ledger);
    const gone = 77n;
    const realStatus = s.ledger.handStatus.bind(s.ledger);
    s.ledger.handStatus = (id) => (id === gone ? Promise.resolve({ phase: Phase.Voided, lastProgress: 1, actorSeat: null }) : realStatus(id));
    let reads = 0;
    s.ledger.loadTable = async () => {
      const v = await real();
      return ++reads <= staleReads ? { ...v, openHandId: gone } : v;
    };
    return s;
  };

  it("at startup, naming a hand as open that is already voided, does not halt", async () => {
    const s = restartedOn(3);
    await s.loop.start();
    await until(() => s.ledger.core.hands.size >= 1 || s.loop.status === "halted", "the first hand");
    expectHealthy(s);
  });

  it("at startup still halts when every read says so", async () => {
    const s = restartedOn(1_000);
    await s.loop.start();
    await until(() => s.loop.status === "halted", "the halt");
    expect(s.sink.lastState().haltReason).toContain("is open on the chain in phase");
  });
});

describe("a seat that cannot pay the hand fee and keep a chip", () => {
  it("offline, does not hold up the seats that can play", async () => {
    const s = (current = setup([...silent(2), { seat: 2, stack: 10n }], { config: { handFee: 10n } }));
    (s.players[2] as { online: boolean }).online = false;
    await s.loop.start();
    await until(() => s.ledger.core.openHandId !== 0n, "a hand", 1_000);
  });

  it("does not count towards the two seats a hand needs", async () => {
    const s = (current = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 10n }], { config: { handFee: 10n } }));
    let asked = 0;
    const real = s.ledger.openHand.bind(s.ledger);
    s.ledger.openHand = (...args) => {
      asked += 1;
      return real(...args);
    };
    await s.loop.start();
    await wait(100);
    expect(asked).toBe(0);
    expect(s.loop.status).toBe("idle");
  });
});

describe("an action that arrives in time over a slow RPC", () => {
  const play = async (simulateMs: number): Promise<{ s: Scenario; id: bigint }> => {
    const s = (current = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n, silentAction: true }], { config: { actTimeout: 1 } }));
    const real = s.ledger.simulate.bind(s.ledger);
    let first = true;
    s.ledger.simulate = async (call) => {
      if (first && call.kind === "act") {
        first = false;
        await wait(simulateMs);
      }
      return real(call);
    };
    await s.loop.start();
    await until(() => s.ledger.core.openHandId !== 0n, "a hand");
    const id = s.ledger.core.openHandId;
    await until(() => (s.ledger.core.acted.get(id)?.length ?? 0) >= 1, "the first step", 12_000);
    return { s, id };
  };

  it("is played, not timed out, when the simulation ends after the deadline", async () => {
    const { s, id } = await play(2_500);
    expect(s.ledger.core.acted.get(id)?.[0]).toMatchObject({ seat: 0, action: 2, timedOut: false });
    expectHealthy(s);
  }, 20_000);

  it("holds the clock for a bounded time only", async () => {
    const { s, id } = await play(9_000);
    expect(s.ledger.core.acted.get(id)?.[0]).toMatchObject({ seat: 0, timedOut: true });
    expectHealthy(s);
  }, 20_000);
});
