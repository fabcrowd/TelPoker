import { afterEach, describe, expect, it } from "vitest";
import { setup, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

const silent = (n: number): { seat: number; stack: bigint; silentAction: true }[] =>
  Array.from({ length: n }, (_, seat) => ({ seat, stack: 500n, silentAction: true as const }));

const timeouts = (s: Scenario): number => s.ledger.core.sent.filter((k) => k === "timeout").length;

/** From now on, the first status read answers as it was and then a player's own act lands: the race the server's timeout loses. */
function raceNextStatusRead(s: Scenario, nextLeaves: boolean): void {
  const original = s.ledger.handStatus.bind(s.ledger);
  let fired = false;
  s.ledger.handStatus = async (id) => {
    const status = await original(id);
    if (!fired) {
      fired = true;
      s.ledger.externalAct(id, nextLeaves);
    }
    return status;
  };
}

describe("a late action racing the server's timeout", () => {
  it("leaves a healthy table alone when the next seat is not leaving, and sends no more timeouts for the old seat", async () => {
    const s = (current = setup(silent(3), { config: { actTimeout: 1 }, tooEarlyRetryMs: 20 }));
    await s.loop.start();
    await until(() => s.sink.lastState().hand?.turn != null, "a seat on the clock");
    const handId = s.ledger.core.openHandId;
    raceNextStatusRead(s, false);
    await until(() => (s.ledger.core.acted.get(handId)?.length ?? 0) >= 2, "the direct act and then the next seat's own timeout", 8_000);
    expect(s.ledger.core.halted).toBeNull();
    expect(s.loop.status).not.toBe("halted");
    const [direct, second] = s.ledger.core.acted.get(handId) ?? [];
    expect(direct?.timedOut).toBe(false);
    expect(second?.timedOut).toBe(true);
    expect(second?.seat).not.toBe(direct?.seat);
    // One refused send at most (the race itself); never the five retries of a stale timeout.
    expect(timeouts(s)).toBeLessThanOrEqual(2);
  }, 25_000);

  it("resyncs from the chain when the next seat was leaving and the chain folded it, without halting", async () => {
    const s = (current = setup(silent(3), { config: { actTimeout: 1 }, tooEarlyRetryMs: 20 }));
    await s.loop.start();
    await until(() => s.sink.lastState().hand?.turn != null, "a seat on the clock");
    const handId = s.ledger.core.openHandId;
    raceNextStatusRead(s, true);
    await until(() => s.sink.results().length >= 1, "the hand to finish", 8_000);
    expect(s.ledger.core.halted).toBeNull();
    expect(s.loop.status).not.toBe("halted");
    const events = s.ledger.core.acted.get(handId) ?? [];
    expect(events[0]?.timedOut).toBe(false);
    expect(events[1]?.timedOut).toBe(true);
  }, 25_000);
});

describe("a hand someone else already voided", () => {
  it("is not an error: no halt and the loop goes on to the next hand", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 500n },
        { seat: 1, stack: 500n },
        { seat: 2, stack: 500n, silentSeed: true },
      ],
      { seedWaitMs: 80, config: { seedTimeout: 1 }, tooEarlyRetryMs: 20 },
    ));
    await s.loop.start();
    await until(() => s.ledger.core.openHandId !== 0n, "a hand waiting for seeds");
    const handId = s.ledger.core.openHandId;
    s.ledger.externalVoid(handId); // a player's own voidHand, before the server's clock is due
    await until(() => s.ledger.core.hands.size >= 2, "the next hand", 8_000);
    expect(s.ledger.core.halted).toBeNull();
    expect(s.loop.status).not.toBe("halted");
    expect(s.ledger.core.sent.filter((k) => k === "voidHand").length).toBeLessThanOrEqual(1);
  }, 25_000);
});

describe("the turn clock", () => {
  it("is the contract's lastProgress plus actTimeout, not the server's read time", async () => {
    const s = (current = setup(silent(2), { config: { actTimeout: 2 } }));
    s.ledger.core.clockLagSeconds = 5; // the chain's lastProgress is 5 s behind the server's clock
    await s.loop.start();
    await until(() => s.sink.lastState().hand?.turn != null, "a seat on the clock");
    const status = await s.ledger.handStatus(s.ledger.core.openHandId);
    const turn = s.sink.lastState().hand?.turn;
    // Shown on the wall clock: the contract's deadline plus the measured 5 s (and under 1 s of the timestamp's rounding).
    const contractMs = (status.lastProgress + 2) * 1000;
    expect(turn?.deadlineMs).toBeGreaterThanOrEqual(contractMs + 5_000);
    expect(turn?.deadlineMs).toBeLessThan(contractMs + 6_100);
    // Left out: pages read it, when present, as wall-clock time in place of deadlineMs.
    expect(turn?.deadlineAt).toBeUndefined();
    // The server's own timeout never goes out before the time it showed.
    await until(() => s.ledger.core.sent.includes("timeout"), "the timeout", 15_000);
    expect(s.ledger.core.sentAt[s.ledger.core.sent.indexOf("timeout")]).toBeGreaterThanOrEqual(turn?.deadlineMs as number);
  }, 25_000);
});

