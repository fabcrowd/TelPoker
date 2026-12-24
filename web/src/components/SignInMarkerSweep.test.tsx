import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoSignIn } from "../lib/useAutoSignIn";
import { resolveWallet, type Eip1193Provider } from "../lib/wallet";
import { SignInMarkerSweep } from "./SignInMarkerSweep";

vi.mock("../lib/wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));

const provider: Eip1193Provider = { request: async () => null };
const later = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, "", "/?signin=metamask&x=1");
  vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("the marker on a page whose button may never come", () => {
  it("is removed when no sign-in button uses it", async () => {
    render(<SignInMarkerSweep />);
    expect(window.location.search).toContain("signin");
    await later(5_000);
    expect(window.location.search).toBe("?x=1");
  });

  it("is still there for a button that mounts after the sweep", async () => {
    render(<SignInMarkerSweep />);
    await later(2_000);
    const start = vi.fn();
    renderHook(() => useAutoSignIn(start));
    await later(10);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("is left to a button that mounted first and is not ready yet", async () => {
    const start = vi.fn();
    const hook = renderHook(({ ready }) => useAutoSignIn(start, { ready }), { initialProps: { ready: false } });
    render(<SignInMarkerSweep />);
    await later(20_000);
    expect(window.location.search).toContain("signin");
    hook.rerender({ ready: true });
    await later(10);
    expect(start).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("?x=1");
  });
});
