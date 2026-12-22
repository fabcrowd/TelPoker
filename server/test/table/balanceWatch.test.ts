import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BALANCE_READ_MS, watchBalance, type BalanceWatch } from "../../src/table/balanceWatch";
import { tableState } from "../../src/table/service";

describe("relayer balance watch", () => {
  let watch: BalanceWatch | undefined;
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    watch?.stop();
    vi.useRealTimers();
  });

  function start(answers: (bigint | Error)[], minWei = 100n) {
    const read = vi.fn(async () => {
      const next = answers.shift() ?? 0n;
      if (next instanceof Error) throw next;
      return next;
    });
    const warn = vi.fn();
    watch = watchBalance({ read, minWei, warn });
    return { read, warn, watch };
  }

  it("reads at once and then every 60 s, and keeps the last value", async () => {
    expect(BALANCE_READ_MS).toBe(60_000);
    const { read, watch: w } = start([500n, 400n]);
    expect(w.last()).toEqual({ balanceWei: null, low: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.last()).toEqual({ balanceWei: 500n, low: false });
    await vi.advanceTimersByTimeAsync(BALANCE_READ_MS);
    expect(w.last()).toEqual({ balanceWei: 400n, low: false });
    w.stop();
    await vi.advanceTimersByTimeAsync(5 * BALANCE_READ_MS);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("warns once each time the balance drops under the minimum", async () => {
    const { warn, watch: w } = start([100n, 99n, 98n, 200n, 1n]);
    await vi.advanceTimersByTimeAsync(0);
    expect(warn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(BALANCE_READ_MS);
    expect(w.last()).toEqual({ balanceWei: 99n, low: true });
    expect(warn).toHaveBeenCalledWith({ balanceWei: "99", minWei: "100" }, "relayer balance is low");
    await vi.advanceTimersByTimeAsync(BALANCE_READ_MS);
    expect(warn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2 * BALANCE_READ_MS);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("logs a failed read, keeps the last value and goes on", async () => {
    const { warn, watch: w } = start([500n, new Error("rpc down"), 300n]);
    await vi.advanceTimersByTimeAsync(BALANCE_READ_MS);
    expect(warn).toHaveBeenCalledWith({ reason: "rpc down" }, "reading the relayer balance failed");
    expect(w.last()).toEqual({ balanceWei: 500n, low: false });
    await vi.advanceTimersByTimeAsync(BALANCE_READ_MS);
    expect(w.last().balanceWei).toBe(300n);
  });
});

describe("table state for /readyz", () => {
  it("is running, halted or stopping, and halted wins", () => {
    expect((["starting", "idle", "running"] as const).map((s) => tableState(s, false))).toEqual(["running", "running", "running"]);
    expect(tableState("running", true)).toBe("stopping");
    expect(tableState("stopped", false)).toBe("stopping");
    expect(tableState("halted", false)).toBe("halted");
    expect(tableState("halted", true)).toBe("halted");
  });
});
