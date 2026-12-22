import { afterEach, describe, expect, it } from "vitest";
import { TOO_EARLY_MAX_RETRIES, TooEarlyError } from "../../src/table/types";
import { checkTableTimeouts, sendTimeGated } from "../../src/table/timeGate";
import { TEST_CONFIG } from "./fakeLedger";
import { setup, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

const silentPair = [
  { seat: 0, stack: 500n },
  { seat: 1, stack: 500n, silentAction: true },
];

describe("a time-gated call that the chain finds too early", () => {
  it("is retried and does not halt the table", async () => {
    const s = (current = setup(silentPair, { config: { actTimeout: 1 }, tooEarlyRetryMs: 300 }));
    await s.loop.start();
    await until(() => s.sink.lastState().hand?.turn?.seat === 1, "the silent seat on the clock");
    // The chain's clock now runs a second behind ours: the first timeout reverts as too early, a later one passes.
    s.ledger.core.clockLagSeconds = 1;
    await until(() => s.ledger.core.sent.filter((k) => k === "timeout").length >= 2, "a retried timeout", 6_000);
    await until(() => [...s.ledger.core.acted.values()].flat().some((e) => e.timedOut), "the timeout to apply", 6_000);
    expect(s.ledger.core.halted).toBeNull();
    expect(s.loop.status).not.toBe("halted");
  });

  it("halts the table as for any failed call once the retries are used up", async () => {
    const s = (current = setup(silentPair, { config: { actTimeout: 1 }, tooEarlyRetryMs: 10 }));
    await s.loop.start();
    await until(() => s.sink.lastState().hand?.turn?.seat === 1, "the silent seat on the clock");
    s.ledger.core.clockLagSeconds = 60; // never catches up
    await until(() => s.loop.status === "halted", "the table to halt", 6_000);
    expect(s.sink.lastState().haltReason).toContain("too early");
    expect(s.ledger.core.sent.filter((k) => k === "timeout")).toHaveLength(TOO_EARLY_MAX_RETRIES + 1);
  });
});

describe("sendTimeGated", () => {
  it("passes other errors through at once", async () => {
    let calls = 0;
    await expect(
      sendTimeGated(
        () => {
          calls += 1;
          return Promise.reject(new Error("boom"));
        },
        { tooEarlyRetryMs: 1 },
        () => Promise.resolve(),
      ),
    ).rejects.toThrow("boom");
    expect(calls).toBe(1);
  });

  it("retries a too-early rejection and returns the first success", async () => {
    let calls = 0;
    const result = await sendTimeGated(
      () => (++calls < 3 ? Promise.reject(new TooEarlyError("timeout")) : Promise.resolve("ok")),
      { tooEarlyRetryMs: 1 },
      () => Promise.resolve(),
    );
    expect(result).toBe("ok");
    expect(calls).toBe(3);
  });
});

describe("startup check of the contract timeouts", () => {
  const options = { seedWaitMs: 20_000 };
  it("accepts a table with room", () => {
    expect(() => checkTableTimeouts(1, { ...TEST_CONFIG, actTimeout: 15, seedTimeout: 30 }, options)).not.toThrow();
  });
  it("refuses an actTimeout under 15 s", () => {
    expect(() => checkTableTimeouts(1, { ...TEST_CONFIG, actTimeout: 14, seedTimeout: 30 }, options)).toThrow("actTimeout is 14 s");
  });
  it("refuses a seedTimeout under the seed wait plus 10 s", () => {
    expect(() => checkTableTimeouts(1, { ...TEST_CONFIG, actTimeout: 30, seedTimeout: 29 }, options)).toThrow("seedTimeout is 29 s");
  });
});
