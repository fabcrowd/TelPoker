import { describe, expect, it } from "vitest";
import type { PublicClient } from "viem";
import { ACT_TIMEOUT_SECONDS, SEED_TIMEOUT_SECONDS, SETTLE_TIMEOUT_SECONDS, HAND_FEE_WEI, BIG_BLIND_WEI } from "../../src/table/config.js";
import { CLOCK_MARGIN_SECONDS, advanceChainTime, forkAdvanceSeconds, secondsLeft, waitForDeadline, type RpcRequester } from "../../src/table/chainTime.js";
import { allowedFromSeconds, secondsRequired, secondsUntilTimeout, type TimeoutState } from "../../src/table/browser/chainView.js";

const BETTING = 4;
const OPENED = 1;
const state = (over: Partial<TimeoutState>): TimeoutState => ({
  phase: BETTING, lastProgress: 1_800_000_000, actTimeout: 30, seedTimeout: 40, settleTimeout: 45, actorSeat: 0, actorLeaving: false, ...over,
});

describe("seconds left before the contract accepts a gated call", () => {
  it("is the timeout plus the clock margin right after progress", () => {
    expect(secondsLeft(1_000, 30, 1_000)).toBe(30 + CLOCK_MARGIN_SECONDS);
  });

  it("counts down with the clock and stops at zero", () => {
    expect(secondsLeft(1_000, 30, 1_020)).toBe(10 + CLOCK_MARGIN_SECONDS);
    expect(secondsLeft(1_000, 30, 1_032)).toBe(0);
    expect(secondsLeft(1_000, 30, 9_999)).toBe(0);
  });

  it("rounds a fractional clock up, never down", () => {
    expect(secondsLeft(1_000, 30, 1_031.2)).toBe(1);
  });
});

describe("seconds until the next move anyone can make: Betting", () => {
  const now = 1_800_000_000;
  it("is the act timeout plus the margin right after progress", () => {
    expect(secondsUntilTimeout(state({}), now)).toBe(30 + CLOCK_MARGIN_SECONDS);
    expect(allowedFromSeconds(state({}))).toBe(now + 30);
  });

  it("is zero at once when the seat to act asked to leave", () => {
    expect(secondsRequired(state({ actorLeaving: true }))).toBe(0);
    expect(secondsUntilTimeout(state({ actorLeaving: true }), now)).toBe(CLOCK_MARGIN_SECONDS);
    expect(secondsUntilTimeout(state({ actorLeaving: true }), now + 5)).toBe(0);
  });
});

describe("seconds until the next move anyone can make: the other phases", () => {
  const now = 1_800_000_000;
  it("Opened waits the seed timeout, and a leaving actor shortens only Betting", () => {
    expect(secondsRequired(state({ phase: OPENED }))).toBe(40);
    expect(secondsRequired(state({ phase: OPENED, actorLeaving: true }))).toBe(40);
    expect(secondsUntilTimeout(state({ phase: OPENED }), now + 42)).toBe(0);
  });

  it("Blinds, AwaitDeal and AwaitSettle wait the settle timeout", () => {
    for (const phase of [2, 3, 5]) {
      expect(secondsRequired(state({ phase }))).toBe(45);
      expect(secondsUntilTimeout(state({ phase }), now + 47)).toBe(0);
      expect(secondsUntilTimeout(state({ phase }), now + 10)).toBe(37);
    }
  });
});

describe("the fork's clock", () => {
  it("moves just past the deadline, and not at all when the chain is already there", () => {
    expect(forkAdvanceSeconds(1_000, 30, 1_010)).toBe(21);
    expect(forkAdvanceSeconds(1_000, 30, 1_030)).toBe(1);
    expect(forkAdvanceSeconds(1_000, 30, 1_031)).toBe(0);
    expect(forkAdvanceSeconds(1_000, 30, 5_000)).toBe(0);
  });

  it("advanceChainTime raises the time, then mines exactly one block", async () => {
    const calls: { method: string; params?: unknown[] }[] = [];
    const rpc: RpcRequester = { request: async (args) => { calls.push(args); return null; } };
    await advanceChainTime(rpc, 25);
    expect(calls).toEqual([{ method: "evm_increaseTime", params: [25] }, { method: "evm_mine", params: [] }]);
    await expect(advanceChainTime(rpc, -1)).rejects.toThrow(/cannot advance/);
  });
});

describe("waiting for a deadline", () => {
  const client = (timestamp: bigint): PublicClient => ({ getBlock: async () => ({ timestamp }) }) as unknown as PublicClient;

  it("fork: advances the clock by the missing seconds and does not sleep", async () => {
    const calls: string[] = [];
    const rpc: RpcRequester = { request: async (a) => { calls.push(`${a.method}${a.params?.length ? `:${String(a.params[0])}` : ""}`); return null; } };
    await waitForDeadline({ mode: "fork", client: client(1_010n), rpc, lastProgress: 1_000, timeoutSeconds: 30 });
    expect(calls).toEqual(["evm_increaseTime:21", "evm_mine"]);
  });

  it("fork: sends nothing when the chain is already past the deadline", async () => {
    const calls: string[] = [];
    const rpc: RpcRequester = { request: async (a) => { calls.push(a.method); return null; } };
    await waitForDeadline({ mode: "fork", client: client(2_000n), rpc, lastProgress: 1_000, timeoutSeconds: 30 });
    expect(calls).toEqual([]);
  });

  it("real: sleeps wall-clock seconds and makes no RPC call at all", async () => {
    const slept: number[] = [];
    const rpc: RpcRequester = { request: async () => { throw new Error("the real chain is never moved"); } };
    const now = Date.now() / 1000;
    await waitForDeadline({
      mode: "real", client: client(0n), rpc, lastProgress: Math.floor(now) - 25, timeoutSeconds: 30,
      sleep: async (ms) => { slept.push(ms); throw new Error("stop after the first sleep"); },
    }).catch(() => undefined);
    expect(slept.length).toBeGreaterThan(0);
    expect(slept[0]).toBeGreaterThan(0);
    expect(slept[0]).toBeLessThanOrEqual((5 + CLOCK_MARGIN_SECONDS) * 1000);
  });
});

describe("the table's timeouts in seconds", () => {
  // server/src/table/timeGate.ts: actTimeout at least 15 s; seedTimeout at least the seed wait (20 s default) plus 10 s.
  const SERVER_MIN_ACT = 15;
  const SERVER_SEED_ROOM = 10;
  const SERVER_SEED_WAIT_SECONDS = 20;

  it("satisfy the server's startup checks in both modes", () => {
    for (const mode of ["fork", "real"] as const) {
      expect(ACT_TIMEOUT_SECONDS[mode]).toBeGreaterThanOrEqual(SERVER_MIN_ACT);
      expect(SEED_TIMEOUT_SECONDS[mode]).toBeGreaterThanOrEqual(SERVER_SEED_WAIT_SECONDS + SERVER_SEED_ROOM);
      expect(SETTLE_TIMEOUT_SECONDS[mode]).toBeGreaterThan(0);
    }
  });

  it("give a person on the real table at least 45 seconds to act", () => {
    expect(ACT_TIMEOUT_SECONDS.real).toBeGreaterThanOrEqual(45);
  });

  it("the hand fee is a test value of at most the big blind", () => {
    expect(HAND_FEE_WEI).toBe(10n ** 13n);
    expect(HAND_FEE_WEI).toBeLessThanOrEqual(BIG_BLIND_WEI);
  });
});
