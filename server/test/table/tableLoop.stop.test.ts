// Stopping a table: bounded, no new hand, no early time-gated call, rake swept and fees claimed once.
import { Phase } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { shutDown, STOP_TABLES_LIMIT_MS } from "../../src/table/shutdown";
import { setup, until, type Scenario } from "./harness";

afterEach(() => {
  vi.useRealTimers();
});

const FEE = 10n;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const pair = (silentAction: boolean): { seat: number; stack: bigint; silentAction: boolean }[] => [
  { seat: 0, stack: 500n, silentAction },
  { seat: 1, stack: 500n, silentAction },
];
const onTheClock = (s: Scenario): Promise<void> => until(() => s.sink.publicLog.length > 0 && s.sink.lastState().hand?.turn != null, "a seat on the clock");
const count = (s: Scenario, kind: string): number => s.ledger.core.sent.filter((k) => k === kind).length;

describe("stop while recovering a hand an earlier process left open", () => {
  it.each([
    ["Betting", (_s: Scenario) => undefined],
    ["AwaitSettle", (s: Scenario) => s.ledger.externalTimeout(s.ledger.core.openHandId)],
  ])("in %s sends nothing: the deadline has not passed", async (_phase, prepare) => {
    const first = setup(pair(true));
    await first.loop.start();
    await onTheClock(first);
    first.ledger.hang = true; // the first process is gone
    prepare(first);
    const s = setup([], {}, first.ledger.fork());
    await s.loop.start();
    await wait(50);
    const before = s.ledger.core.sent.length;
    await s.loop.stop();
    await wait(150);
    expect(s.ledger.core.sent.slice(before)).toEqual([]);
    expect(s.ledger.core.halted).toBeNull();
    expect(s.loop.status).toBe("stopped");
  });

  it("does not send a refused call again early", async () => {
    const first = setup(pair(true), { config: { actTimeout: 1 } });
    await first.loop.start();
    await onTheClock(first);
    first.ledger.hang = true;
    first.ledger.core.clockLagSeconds = 60; // every timeout is too early
    const s = setup([], { tooEarlyRetryMs: 2_000 }, first.ledger.fork());
    await s.loop.start();
    await until(() => count(s, "timeout") === 1, "a refused timeout");
    await s.loop.stop();
    expect(count(s, "timeout")).toBe(1);
    expect(s.loop.status).toBe("stopped");
  });
});

describe("stop with a hand open", () => {
  it("leaves a hand that does not end within the grace as it is, and still claims the earlier fees", async () => {
    const s = setup(pair(true), { config: { handFee: FEE } });
    s.ledger.core.unclaimed = 40n;
    await s.loop.start();
    await onTheClock(s);
    const id = s.ledger.core.openHandId;
    const before = s.ledger.core.sent.length;
    const started = Date.now();
    await s.loop.stop(100);
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(s.ledger.core.sent.slice(before)).toEqual(["claimHandFees"]);
    expect(s.loop.status).toBe("stopped");
    // Still in Betting on the chain, where anyone can time it out: nobody is locked in.
    expect(await s.ledger.handStatus(id)).toMatchObject({ phase: Phase.Betting });
  });

  it("gives up the seed wait at the end of the grace, with no early void", async () => {
    const s = setup([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n, silentSeed: true }], { seedWaitMs: 30 });
    await s.loop.start();
    await until(() => s.ledger.core.openHandId !== 0n, "a hand waiting for seeds");
    await wait(60); // past the seed wait, before the contract's seed timeout
    await s.loop.stop(50);
    expect(s.ledger.core.sent).toEqual(["openHand"]);
    expect(s.loop.status).toBe("stopped");
  });

  it("lets a hand that is being played finish", async () => {
    const s = setup(pair(false), { config: { handFee: FEE } });
    await s.loop.start();
    await onTheClock(s);
    const id = s.ledger.core.openHandId;
    await s.loop.stop();
    expect(s.ledger.core.hands.get(id)?.done).toBe(Phase.Settled);
    expect(count(s, "claimHandFees")).toBe(1);
    expect(s.ledger.core.unclaimed).toBe(0n);
  });
});

describe("stop between hands", () => {
  it("does not open a hand, even one already waiting behind a queued leave", async () => {
    const s = setup([...pair(true), { seat: 2, stack: 500n }]);
    const releaseKeys = s.ledger.holdKeyReads();
    await s.loop.start();
    await wait(20); // the seats are read; the session keys are not
    const releaseWrites = s.ledger.holdWrites();
    const reply = await s.loop.requestLeave(s.players[2]?.address as `0x${string}`, {
      type: "leave", table: 1, nonce: "1", deadline: Math.floor(Date.now() / 1000) + 3600, signature: `0x${"11".repeat(65)}`,
    });
    expect(reply.ok).toBe(true);
    releaseKeys();
    await wait(60); // openHand now waits for the leave
    const stopped = s.loop.stop();
    await wait(60);
    releaseWrites();
    await stopped;
    await wait(50);
    expect(s.ledger.core.sent).toEqual(["requestLeave"]);
    expect(s.loop.status).toBe("stopped");
  });

  it("does not sit out a long idle poll", async () => {
    const s = setup(pair(true), { idlePollMs: 5_000 });
    const releaseKeys = s.ledger.holdKeyReads();
    await s.loop.start();
    await wait(20);
    const started = Date.now();
    const stopped = s.loop.stop();
    releaseKeys();
    await stopped;
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(s.ledger.core.sent).toEqual([]);
  });

  it("claims unclaimed fees once and sweeps rake once; a second stop sends nothing", async () => {
    const s = setup([{ seat: 0, stack: 500n }], { config: { handFee: FEE } });
    s.ledger.core.unclaimed = 40n;
    s.ledger.core.unswept = 7n;
    await s.loop.start();
    await s.loop.stop();
    await s.loop.stop();
    expect(s.ledger.core.sent).toEqual(["sweepRake", "claimHandFees"]);
    expect(s.ledger.core.claimed).toBe(40n);
  });

  it("sends nothing when there is nothing to sweep or claim", async () => {
    const s = setup([{ seat: 0, stack: 500n }], { config: { handFee: FEE } });
    await s.loop.start();
    await s.loop.stop();
    expect(s.ledger.core.sent).toEqual([]);
    expect(s.loop.status).toBe("stopped");
  });
});

describe("stop with a relayed buy-in or leave under way", () => {
  const signed = () => ({ table: 1, nonce: "1", deadline: Math.floor(Date.now() / 1000) + 3600, signature: `0x${"11".repeat(65)}` as const });
  const leave = (s: Scenario, player: number) => s.loop.requestLeave(s.players[player]?.address as `0x${string}`, { type: "leave", ...signed() });
  const buyIn = (s: Scenario, player: number) => s.loop.requestBuyIn(s.players[player]?.address as `0x${string}`, { type: "buyIn", seat: 1, amount: "500", ...signed() });
  /** Seat 0 is taken; the second player has a profile and no seat. */
  const oneSeated = (): Scenario => {
    const s = setup(pair(true), { config: { handFee: FEE } });
    s.ledger.core.seats.delete(1);
    return s;
  };
  /** From now on every simulation waits until the returned function is called: the request at the head of the queue is not sent yet. */
  const holdSimulations = (s: Scenario): (() => void) => {
    let release = (): void => undefined;
    const held = new Promise<null>((resolve) => (release = () => resolve(null)));
    s.ledger.simulate = () => held;
    return release;
  };

  // No rake or fees here or in the test of the limit: their transactions would wait behind the leave and hide a stop that does not.
  it("does not end before the leave's receipt", async () => {
    const s = oneSeated();
    await s.loop.start();
    const releaseWrites = s.ledger.holdWrites();
    expect(await leave(s, 0)).toEqual({ ok: true });
    let ended = false;
    const stopped = s.loop.stop().then(() => (ended = true));
    await wait(80);
    expect(ended).toBe(false);
    expect(s.loop.status).not.toBe("stopped");
    releaseWrites();
    await stopped;
    expect(s.ledger.core.sent).toEqual(["requestLeave"]);
    expect(s.sink.lastState()).toMatchObject({ status: "stopped", pending: [], seats: [] });
  });

  it("still sends a leave asked for before the stop, and refuses the buy-in queued behind it", async () => {
    const s = oneSeated();
    await s.loop.start();
    const releaseSimulations = holdSimulations(s);
    const left = leave(s, 0);
    const bought = buyIn(s, 1);
    await wait(20);
    const stopped = s.loop.stop();
    await wait(20);
    releaseSimulations();
    expect(await left).toEqual({ ok: true });
    expect(await bought).toMatchObject({ ok: false, code: "REJECTED", message: "This table is stopping." });
    await stopped;
    await wait(50);
    expect(s.ledger.core.sent).toEqual(["requestLeave"]);
    expect(s.loop.status).toBe("stopped");
  });

  it("refuses a buy-in whose simulation was running when the stop began", async () => {
    const s = oneSeated();
    await s.loop.start();
    const releaseSimulations = holdSimulations(s);
    const bought = buyIn(s, 1);
    await wait(20);
    const stopped = s.loop.stop();
    releaseSimulations();
    expect(await bought).toMatchObject({ ok: false, code: "REJECTED", message: "This table is stopping." });
    await stopped;
    await wait(50);
    expect(s.ledger.core.sent).toEqual([]);
  });

  it("tells a player whose queued leave meets a halted table to leave from their wallet", async () => {
    const s = setup([...pair(true), { seat: 2, stack: 500n, noSessionKey: true }]);
    s.ledger.core.failNext.add("removeSeat");
    const releaseKeys = s.ledger.holdKeyReads();
    await s.loop.start();
    await wait(20);
    const releaseSimulations = holdSimulations(s);
    const first = leave(s, 0);
    const second = leave(s, 1);
    releaseKeys();
    await until(() => s.loop.status === "halted", "the table to halt");
    releaseSimulations();
    await first;
    expect(await second).toMatchObject({ ok: false, code: "HALTED", message: expect.stringContaining("Leave from my wallet") });
    await s.loop.stop();
  });

  it("is not a clean stop when the leave is still unconfirmed at the limit", async () => {
    vi.useFakeTimers();
    const s = oneSeated();
    await s.loop.start();
    s.ledger.holdWrites();
    expect(await leave(s, 0)).toEqual({ ok: true });
    const nothing = async (): Promise<void> => undefined;
    const warnings: string[] = [];
    let clean: boolean | null = null;
    const tables = { stop: () => s.loop.stop(), loops: new Map([[1, s.loop]]) };
    void shutDown({ tables, closeApp: nothing, closeDb: nothing, warn: (_o, msg) => warnings.push(msg) }).then((v) => (clean = v));
    await vi.advanceTimersByTimeAsync(STOP_TABLES_LIMIT_MS - 1);
    expect(clean).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(clean).toBe(false);
    expect(warnings).toEqual(["stopping the tables did not finish"]);
    expect(s.ledger.core.sent).toEqual([]);
  });
});
