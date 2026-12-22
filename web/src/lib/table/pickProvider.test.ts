import type { DiscoveredWallet } from "@telcoinpoker/shared";
import { describe, expect, it, vi } from "vitest";
import type { Eip1193Provider } from "../wallet";
import { chooseProvider, watchWalletEvents } from "./pickProvider";

const provider = (name: string): Eip1193Provider => ({ request: async () => name });
const announced = (rdns: string, p: Eip1193Provider): DiscoveredWallet =>
  ({ info: { uuid: rdns, name: rdns, icon: "", rdns }, provider: p as never }) as DiscoveredWallet;

describe("chooseProvider", () => {
  it("takes MetaMask even when another extension owns window.ethereum", () => {
    const metaMask = provider("metamask");
    const uniswap = provider("uniswap");
    const wallets = [announced("org.uniswap.app", uniswap), announced("io.metamask", metaMask)];
    expect(chooseProvider(wallets, uniswap)).toBe(metaMask);
  });

  it("keeps the legacy window.ethereum when MetaMask did not announce itself", () => {
    const legacy = provider("legacy");
    expect(chooseProvider([announced("org.uniswap.app", provider("uniswap"))], legacy)).toBe(legacy);
  });

  it("falls back to the first announced wallet, then to nothing", () => {
    const only = provider("only");
    expect(chooseProvider([announced("com.example", only)], null)).toBe(only);
    expect(chooseProvider([], null)).toBeNull();
  });
});

describe("watchWalletEvents", () => {
  it("subscribes to account and network changes and unsubscribes", () => {
    const on = vi.fn();
    const removeListener = vi.fn();
    const stop = watchWalletEvents({ request: async () => null, on, removeListener } as Eip1193Provider, () => undefined);
    expect(on.mock.calls.map((c) => c[0])).toEqual(["accountsChanged", "chainChanged"]);
    stop();
    expect(removeListener.mock.calls.map((c) => c[0])).toEqual(["accountsChanged", "chainChanged"]);
  });

  it("does nothing for a wallet without events", () => {
    expect(() => watchWalletEvents(provider("plain"), () => undefined)()).not.toThrow();
  });
});
