import { afterEach, describe, expect, it } from "vitest";
import { setup, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

describe("a chain clock that runs behind the server's", () => {
  it("still lands the timeout without using up the too-early retries", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 500n, silentAction: true },
        { seat: 1, stack: 500n, silentAction: true },
      ],
      { config: { actTimeout: 1 }, tooEarlyRetryMs: 20 },
    ));
    s.ledger.core.clockLagSeconds = 8;
    await s.loop.start();
    await until(() => s.ledger.core.openHandId !== 0n && (s.ledger.core.acted.get(s.ledger.core.openHandId)?.length ?? 0) >= 1, "the first timeout", 15_000);
    expect(s.ledger.core.halted).toBeNull();
    expect(s.loop.status).not.toBe("halted");
    // Every timeout sent was accepted: none was refused as too early and retried.
    const accepted = [...s.ledger.core.acted.values()].flat().filter((e) => e.timedOut).length;
    expect(s.ledger.core.sent.filter((k) => k === "timeout")).toHaveLength(accepted);
  }, 30_000);
});
