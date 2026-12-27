import { act, cleanup, renderHook } from "@testing-library/react";
import type { HandResultView } from "@telcoinpoker/shared";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tableActions } from "../../components/table/useTableActions";
import { chainOf, CONFIG, fakeProvider, tableState } from "./fixtures";
import { forceReducedMotion, setMotionMode } from "./motion";
import { NOTICE_MS, useExpiringNotice, useLocalNotice } from "./notices";
import { useCommitmentCheck } from "./useCommitmentCheck";
import { holdMs } from "./useHeldTable";
import { reconnectDelayMs } from "../backoff";
import { useTableSocket } from "./useTableSocket";
import { useTxList } from "./useTxList";

const mocks = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("./commitment", () => ({ checkHoleCards: mocks.check }));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forceReducedMotion(null);
  setMotionMode("normal");
});

describe("sit and leave report whether the request was sent", () => {
  const signer = { config: CONFIG, sessionKey: generatePrivateKey(), owner: privateKeyToAccount(generatePrivateKey()).address };
  const build = (over: Partial<Parameters<typeof tableActions>[0]>) =>
    tableActions({ tableId: 1, state: tableState(), signer, send: () => true, chain: null, txs: { txs: [], run: async () => true, runOutcome: async () => "included" }, notify: vi.fn(), closeSit: vi.fn(), ...over });

  it("true once sent, false with no key, a closed connection or a failed signature", async () => {
    expect(await build({}).sit(0, 1n)).toBe(true);
    expect(await build({}).leave()).toBe(true);
    for (const over of [{ signer: null }, { send: () => false }, { signer: { ...signer, sessionKey: "0x00" as const } }]) {
      const notify = vi.fn();
      expect(await build({ ...over, notify }).sit(0, 1n)).toBe(false);
      expect(await build({ ...over, notify }).leave()).toBe(false);
      expect(notify).toHaveBeenCalledTimes(2);
    }
  });

  it("a leave that was not sent goes to notifyLeave when the page gives one", async () => {
    const notify = vi.fn();
    const notifyLeave = vi.fn();
    await build({ signer: null, notify, notifyLeave }).leave();
    expect(notifyLeave).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("local notices", () => {
  it("expire even when they mention the session key, and an identical one raised again shows again", () => {
    const { result } = renderHook(() => useLocalNotice("1"));
    act(() => result.current.raise("Your session key request is waiting."));
    expect(result.current.shown?.text).toBe("Your session key request is waiting.");
    act(() => void vi.advanceTimersByTime(NOTICE_MS + 100));
    expect(result.current.shown).toBeNull();
    act(() => result.current.raise("Your session key request is waiting."));
    expect(result.current.shown?.text).toBe("Your session key request is waiting.");
  });

  it("end with the hand, except one that offers the wallet exit, which lasts longer but not forever", () => {
    const { result, rerender } = renderHook(({ hand }) => useLocalNotice(hand), { initialProps: { hand: "1" } });
    act(() => result.current.raise("Stale click."));
    rerender({ hand: "2" });
    expect(result.current.shown).toBeNull();
    act(() => result.current.raise("No key.", "leave-direct"));
    rerender({ hand: "3" });
    act(() => void vi.advanceTimersByTime(NOTICE_MS + 100));
    expect(result.current.shown?.action).toBe("leave-direct");
    act(() => void vi.advanceTimersByTime(60_000));
    expect(result.current.shown).toBeNull();
  });

  it("a server notice with the same text shows again when it is raised again", () => {
    const { result, rerender } = renderHook(({ seq }) => useExpiringNotice("Refused.", false, "1", NOTICE_MS, seq), { initialProps: { seq: 1 } });
    act(() => void vi.advanceTimersByTime(NOTICE_MS + 100));
    expect(result.current).toBeNull();
    rerender({ seq: 2 });
    expect(result.current).toBe("Refused.");
  });
});

describe("holdMs", () => {
  const result: HandResultView = { handId: "1", voided: false, board: [], rake: "0", uncalled: "0", seats: [] };
  it("keeps the reading time when motion is reduced or off, and scales only the animation", () => {
    forceReducedMotion(false);
    setMotionMode("off");
    const reading = holdMs(result);
    expect(reading).toBe(1500);
    setMotionMode("normal");
    const normal = holdMs(result);
    expect(normal).toBe(3200);
    setMotionMode("fast");
    expect(holdMs(result)).toBe(reading + (normal - reading) / 2);
    setMotionMode("cinematic");
    expect(holdMs(result)).toBe(Math.round(1700 * 1.4) + 1500);
    forceReducedMotion(true);
    expect(holdMs(result)).toBe(reading);
    expect(holdMs({ ...result, voided: true })).toBe(0);
  });
});

describe("useCommitmentCheck", () => {
  const chain = chainOf(fakeProvider({ openHand: 0n, phase: 0 }));
  const hole = { handId: "4", seat: 0, cards: [1, 2] as [number, number], salt: "0x00" as const };
  const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it("tries again while the chain has no answer, and stops at the first real one", async () => {
    mocks.check.mockReset().mockResolvedValueOnce("unavailable").mockResolvedValueOnce("unavailable").mockResolvedValue("match");
    const { result } = renderHook(() => useCommitmentCheck(chain, hole));
    await wait(0);
    expect(result.current).toBeNull();
    await wait(60_000);
    expect(result.current).toBe("match");
    expect(mocks.check).toHaveBeenCalledTimes(3);
  });

  it("says unavailable after the last try, and stops when the hand changes", async () => {
    mocks.check.mockReset().mockResolvedValue("unavailable");
    const { result, rerender } = renderHook(({ h }) => useCommitmentCheck(chain, h), { initialProps: { h: hole as typeof hole | null } });
    await wait(60_000);
    expect(result.current).toBe("unavailable");
    const calls = mocks.check.mock.calls.length;
    expect(calls).toBe(5);
    rerender({ h: { ...hole, handId: "5" } });
    await wait(0);
    rerender({ h: null });
    await wait(60_000);
    expect(mocks.check).toHaveBeenCalledTimes(calls + 1);
    expect(result.current).toBeNull();
  });
});

describe("useTxList", () => {
  it("returns the same object when nothing changed", () => {
    const provider = fakeProvider({ openHand: 0n, phase: 0 });
    const settled = (): void => undefined;
    const { result, rerender } = renderHook(() => useTxList(provider, "0xa", settled));
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});

describe("useTableSocket reconnects", () => {
  class FakeSocket {
    static OPEN = 1;
    static all: FakeSocket[] = [];
    readyState = 0;
    onopen: () => void = () => undefined;
    onclose: () => void = () => undefined;
    onmessage: (e: { data: string }) => void = () => undefined;
    constructor(readonly url: string) {
      FakeSocket.all.push(this);
    }
    send(): void {}
    // Like a browser, the close event comes later than the call.
    close(): void {}
    open(): void {
      this.readyState = 1;
      this.onopen();
    }
    drop(): void {
      this.readyState = 3;
      this.onclose();
    }
  }
  const last = (): FakeSocket => FakeSocket.all.at(-1)!;
  const start = () => {
    FakeSocket.all = [];
    vi.stubGlobal("WebSocket", FakeSocket);
    return renderHook(() => useTableSocket({ wsUrl: "ws://localhost/ws", table: 1, owner: null, sessionKey: null, chain: null }));
  };

  it("waits longer after each failed attempt, up to a cap", () => {
    expect([1, 2, 3, 4].map(reconnectDelayMs)).toEqual([1000, 2000, 4000, 8000]);
    expect(reconnectDelayMs(5)).toBe(15_000);
    expect(reconnectDelayMs(50)).toBe(15_000);
  });

  it("counts the attempts and starts again from zero once connected", () => {
    const { result } = start();
    act(() => last().drop());
    expect(result.current.attempts).toBe(1);
    act(() => void vi.advanceTimersByTime(1000));
    act(() => last().drop());
    expect(result.current.attempts).toBe(2);
    act(() => void vi.advanceTimersByTime(1999));
    expect(FakeSocket.all).toHaveLength(2);
    act(() => void vi.advanceTimersByTime(1));
    expect(FakeSocket.all).toHaveLength(3);
    act(() => last().open());
    act(() => last().onmessage({ data: JSON.stringify({ type: "hello", chainId: 2017, handLedger: "0x00000000000000000000000000000000000000a1", authMessage: "prove" }) }));
    expect(result.current).toMatchObject({ attempts: 0, connected: true });
  });

  it("a replaced socket that closes late does not mark the new connection as lost", () => {
    const { result } = start();
    const old = last();
    act(() => old.open());
    act(() => result.current.reconnect());
    expect(result.current.connected).toBe(false);
    act(() => last().open());
    act(() => old.drop());
    expect(result.current.connected).toBe(true);
  });

  it("numbers every server notice, so the same text raised twice can be told apart", async () => {
    const { result } = start();
    const error = { data: JSON.stringify({ type: "error", code: "STALE", message: "Refused." }) };
    await act(async () => last().onmessage(error));
    const first = result.current.noticeSeq;
    await act(async () => last().onmessage(error));
    expect(result.current.notice).toBe("Refused.");
    expect(result.current.noticeSeq).toBe(first + 1);
  });
});
