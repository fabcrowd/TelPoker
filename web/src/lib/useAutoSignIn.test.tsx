import { act, cleanup, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoSignIn } from "./useAutoSignIn";
import { resolveWallet, type Eip1193Provider } from "./wallet";

vi.mock("./wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));

const provider: Eip1193Provider = { request: async () => null };
const settle = (): Promise<void> => act(async () => void (await Promise.resolve()));
const marked = (): void => window.history.replaceState(null, "", "/login?signin=metamask");

beforeEach(() => {
  marked();
  vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.resetAllMocks();
});

describe("the sign-in that starts by itself", () => {
  it("starts once under strict mode and re-renders, with the marker already gone", async () => {
    let searchAtStart: string | null = null;
    const start = vi.fn(() => void (searchAtStart = window.location.search));
    const hook = renderHook(() => useAutoSignIn(start), { wrapper: StrictMode });
    await settle();
    hook.rerender();
    await settle();
    expect(start).toHaveBeenCalledTimes(1);
    expect(searchAtStart).toBe("");
  });

  it("starts once when two buttons are on the page", async () => {
    const start = vi.fn();
    renderHook(() => (useAutoSignIn(start), useAutoSignIn(start)));
    await settle();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("does not start when the person is signed in, and removes the marker", async () => {
    const start = vi.fn();
    renderHook(() => useAutoSignIn(start, { signedIn: true }));
    await settle();
    expect(start).not.toHaveBeenCalled();
    expect(window.location.search).toBe("");
  });

  it("does not start without a wallet", async () => {
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    const start = vi.fn();
    renderHook(() => useAutoSignIn(start));
    await settle();
    expect(start).not.toHaveBeenCalled();
  });

  const later = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const announce = (name: string): Promise<void> => act(async () => void window.dispatchEvent(new Event(name)));
  const none = { provider: null, wallets: [] };

  it.each(["eip6963:announceProvider", "ethereum#initialized"])("starts once for a wallet that arrives late, told by %s", async (event) => {
    vi.useFakeTimers();
    vi.mocked(resolveWallet).mockResolvedValue(none);
    const start = vi.fn();
    renderHook(() => useAutoSignIn(start));
    await later(1_000);
    expect(window.location.search).toBe("?signin=metamask");
    vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
    await announce(event);
    await announce(event);
    await later(10);
    expect(start).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("");
    vi.useRealTimers();
  });

  it("stops listening after 3 seconds and removes the marker", async () => {
    vi.useFakeTimers();
    vi.mocked(resolveWallet).mockResolvedValue(none);
    const start = vi.fn();
    renderHook(() => useAutoSignIn(start));
    await later(3_000);
    expect(window.location.search).toBe("");
    marked();
    vi.mocked(resolveWallet).mockClear().mockResolvedValue({ provider, wallets: [] });
    await announce("eip6963:announceProvider");
    await later(10);
    expect(resolveWallet).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("stops listening when the page part is gone", async () => {
    vi.mocked(resolveWallet).mockResolvedValue(none);
    const hook = renderHook(() => useAutoSignIn(vi.fn()));
    await settle();
    hook.unmount();
    vi.mocked(resolveWallet).mockClear();
    await announce("ethereum#initialized");
    expect(resolveWallet).not.toHaveBeenCalled();
  });

  it("does not start without the marker, and does not search for a wallet", async () => {
    window.history.replaceState(null, "", "/login");
    const start = vi.fn();
    renderHook(() => useAutoSignIn(start));
    await settle();
    expect(start).not.toHaveBeenCalled();
    expect(resolveWallet).not.toHaveBeenCalled();
  });

  it("waits until the page is ready", async () => {
    const start = vi.fn();
    const hook = renderHook(({ ready }) => useAutoSignIn(start, { ready }), { initialProps: { ready: false } });
    await settle();
    expect(start).not.toHaveBeenCalled();
    hook.rerender({ ready: true });
    await settle();
    expect(start).toHaveBeenCalledTimes(1);
  });
});
