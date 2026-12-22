import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "./fixtures";
import { useTableConfig } from "./useTableConfig";

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../api", () => ({ apiRequest: mocks.api }));

const NEWER = { ...CONFIG, contracts: { ...CONFIG.contracts, handLedger: "0x00000000000000000000000000000000000000f6" as const } };
const down = async (): Promise<never> => Promise.reject(new Error("down"));
const up = (data: unknown) => async () => ({ data, meta: undefined });
const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const load = async (table = 1, onReplaced: () => void = () => undefined) => {
  const hook = renderHook(() => useTableConfig(table, onReplaced));
  await wait(0);
  return hook;
};
/** One good visit, so this browser remembers the config. */
const visit = async (table = 1): Promise<void> => {
  mocks.api.mockImplementation(up(CONFIG));
  (await load(table)).unmount();
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  mocks.api.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the remembered table config", () => {
  it("serves while the fetch fails, says so, and is replaced by the next good fetch", async () => {
    await visit();
    mocks.api.mockImplementation(down);
    const onReplaced = vi.fn();
    const { result } = await load(1, onReplaced);
    expect(result.current).toMatchObject({ config: CONFIG, remembered: true });
    expect(result.current.error).not.toBeNull();
    mocks.api.mockImplementation(up(NEWER));
    await wait(1000);
    expect(result.current).toMatchObject({ config: NEWER, remembered: false, error: null });
    expect(onReplaced).toHaveBeenCalledTimes(1);
    mocks.api.mockImplementation(down);
    expect((await load()).result.current.config).toEqual(NEWER);
  });

  it("is not used before the fetch has failed, nor for another table", async () => {
    await visit();
    mocks.api.mockImplementation(() => new Promise(() => undefined));
    expect((await load()).result.current).toMatchObject({ config: null, remembered: false });
    mocks.api.mockImplementation(down);
    expect((await load(2)).result.current).toMatchObject({ config: null, remembered: false });
  });

  it.each([
    ["not JSON", "{"],
    ["null", "null"],
    ["a chain id that is no number", JSON.stringify({ ...CONFIG, chainId: "2017" })],
    ["a contract that is no address", JSON.stringify({ ...CONFIG, contracts: { ...CONFIG.contracts, playerVault: "0x12" } })],
    ["a missing contract", JSON.stringify({ ...CONFIG, contracts: { handLedger: CONFIG.contracts.handLedger } })],
    ["no socket address", JSON.stringify({ ...CONFIG, wsUrl: undefined })],
  ])("is ignored when the stored copy is %s", async (_name, stored) => {
    await visit();
    expect(localStorage.length).toBe(1);
    localStorage.setItem(localStorage.key(0)!, stored);
    mocks.api.mockImplementation(down);
    expect((await load()).result.current).toMatchObject({ config: null, remembered: false });
  });

  it("takes no malformed answer from the fetch either", async () => {
    await visit();
    mocks.api.mockImplementation(up({ ...CONFIG, contracts: {} }));
    expect((await load()).result.current).toMatchObject({ config: CONFIG, remembered: true });
  });

  it("a browser that refuses storage still gets the fetched config", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    mocks.api.mockImplementation(up(CONFIG));
    expect((await load()).result.current).toMatchObject({ config: CONFIG, remembered: false, error: null });
  });
});
