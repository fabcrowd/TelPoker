import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWakeLock, wakeLockSupported } from "./useWakeLock";

class FakeSentinel extends EventTarget {
  released = false;
  release = vi.fn(async (): Promise<void> => {
    this.released = true;
    this.dispatchEvent(new Event("release"));
  });
}

const sentinels: FakeSentinel[] = [];
const grant = async (): Promise<FakeSentinel> => {
  const sentinel = new FakeSentinel();
  sentinels.push(sentinel);
  return sentinel;
};
const request = vi.fn(grant);
let visibility: DocumentVisibilityState = "visible";

const setVisibility = async (value: DocumentVisibilityState): Promise<void> => {
  visibility = value;
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
};
const mount = async (active: boolean) => {
  const hook = renderHook((on: boolean) => useWakeLock(on), { initialProps: active });
  await act(async () => undefined);
  return hook;
};

beforeEach(() => {
  visibility = "visible";
  sentinels.length = 0;
  request.mockReset().mockImplementation(grant);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "visibilityState");
  Reflect.deleteProperty(navigator, "wakeLock");
});

describe("useWakeLock", () => {
  it("asks for a screen lock while active, and not while inactive", async () => {
    await mount(false);
    expect(request).not.toHaveBeenCalled();
    await mount(true);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("screen");
  });

  it("releases the lock when it turns inactive and when it unmounts", async () => {
    const hook = await mount(true);
    hook.rerender(false);
    expect(sentinels[0]?.released).toBe(true);
    hook.rerender(true);
    await act(async () => undefined);
    hook.unmount();
    expect(sentinels[1]?.released).toBe(true);
  });

  it("asks again when the page comes back after the browser released the lock, and not while it is held", async () => {
    await mount(true);
    await setVisibility("visible");
    expect(request).toHaveBeenCalledTimes(1);
    await setVisibility("hidden");
    await act(async () => void (await sentinels[0]?.release()));
    expect(request).toHaveBeenCalledTimes(1);
    await setVisibility("visible");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("ignores a refusal and asks again at the next visibility change", async () => {
    request.mockRejectedValueOnce(new DOMException("battery saver", "NotAllowedError"));
    await mount(true);
    await setVisibility("visible");
    expect(request).toHaveBeenCalledTimes(2);
    expect(sentinels).toHaveLength(1);
  });

  it("asks again when the page came back while a request that is then refused was pending", async () => {
    let refuse: (error: unknown) => void = () => undefined;
    request.mockImplementationOnce(() => new Promise<FakeSentinel>((_resolve, reject) => (refuse = reject)));
    await mount(true);
    await setVisibility("hidden");
    await setVisibility("visible");
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => refuse(new DOMException("refused", "NotAllowedError")));
    expect(request).toHaveBeenCalledTimes(2);
    expect(sentinels).toHaveLength(1);
  });

  it("releases a lock that arrives after it unmounted, and never asks twice at once", async () => {
    let arrive: (sentinel: FakeSentinel) => void = () => undefined;
    request.mockImplementation(() => new Promise<FakeSentinel>((resolve) => (arrive = resolve)));
    const hook = await mount(true);
    await setVisibility("visible");
    expect(request).toHaveBeenCalledTimes(1);
    hook.unmount();
    const late = new FakeSentinel();
    await act(async () => arrive(late));
    expect(late.released).toBe(true);
  });

  it("does nothing where the browser has no wake lock", async () => {
    Reflect.deleteProperty(navigator, "wakeLock");
    expect(wakeLockSupported()).toBe(false);
    const hook = await mount(true);
    await setVisibility("visible");
    hook.unmount();
    expect(request).not.toHaveBeenCalled();
  });
});
