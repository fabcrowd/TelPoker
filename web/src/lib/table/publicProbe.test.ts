import { act, cleanup, renderHook } from "@testing-library/react";
import type { MyAccount, TableServiceConfig } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "./fixtures";
import { useWalletSession } from "./useWalletSession";

const wallet = vi.hoisted(() => ({ request: async ({ method }: { method: string }): Promise<unknown> => (method === "eth_accounts" ? ["0x00000000000000000000000000000000000000d4"] : method === "eth_chainId" ? "0x7e1" : "0x") }));
vi.mock("../wallet", async (original) => ({ ...(await original<object>()), resolveWallet: async () => ({ provider: wallet, wallets: [] }) }));

const ME = { address: "0x00000000000000000000000000000000000000d4", profile: null } as unknown as MyAccount;
type Reply = "429" | "network" | "empty" | "code";
let reply: Reply;
let probes: number;

const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  probes = 0;
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { id: number; method: string } | { id: number; method: string }[];
    if (Array.isArray(body) || body.method !== "eth_getCode") return new Response("no", { status: 503 });
    probes += 1;
    if (reply === "network") throw new TypeError("network");
    if (reply === "429") return new Response("slow down", { status: 429 });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: reply === "code" ? "0x6080" : "0x" }));
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open(config: TableServiceConfig = CONFIG) {
  const hook = renderHook(({ c }) => useWalletSession(c, ME), { initialProps: { c: config } });
  await wait(0);
  return { ...hook, throughWallet: (): boolean => hook.result.current.chain?.reader === wallet };
}

describe("which reader the page uses after a failed probe of the public endpoint", () => {
  it.each(["429", "network"] as const)("%s: retries after 1, 2, 4, 8, then every 15 s, and moves off the wallet on the first good answer", async (failure) => {
    reply = failure;
    const page = await open();
    expect(page.throughWallet()).toBe(true);
    const seen: number[] = [];
    for (const seconds of [1, 2, 4, 8, 15, 15]) {
      await wait(seconds * 1000 - 1);
      const before = probes;
      await wait(1);
      seen.push(probes - before);
    }
    expect(seen).toEqual([1, 1, 1, 1, 1, 1]);
    expect(probes).toBe(7);
    reply = "code";
    await wait(15_000);
    expect(page.throughWallet()).toBe(false);
    await wait(60_000);
    expect(probes).toBe(8);
  });

  it("an empty answer from a lagging node is asked again, and the page moves to the public reader when the code shows", async () => {
    reply = "empty";
    const page = await open();
    expect(page.throughWallet()).toBe(true);
    reply = "code";
    await wait(1000);
    expect(page.throughWallet()).toBe(false);
  });

  it("a chain whose public endpoint keeps saying no code (a local fork) stays on the wallet, and the asking ends after two minutes", async () => {
    reply = "empty";
    const page = await open();
    await wait(121_000);
    const asked = probes;
    expect(asked).toBeGreaterThan(5);
    await wait(120_000);
    expect(probes).toBe(asked);
    expect(page.throughWallet()).toBe(true);
  });

  it("a chain with no preset has no public endpoint to ask", async () => {
    reply = "code";
    const page = await open({ ...CONFIG, chainId: 1 });
    await wait(60_000);
    expect(probes).toBe(0);
    expect(page.throughWallet()).toBe(true);
  });

  it("a new copy of the same config keeps the answer and asks nothing again", async () => {
    reply = "code";
    const page = await open();
    page.rerender({ c: { ...CONFIG } });
    expect(page.throughWallet()).toBe(false);
    await wait(60_000);
    expect(probes).toBe(1);
  });
});
