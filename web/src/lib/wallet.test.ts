import { describe, expect, it } from "vitest";
import { rememberWalletChoice, resolveWallet, type Eip1193Provider } from "./wallet";
import { WALLET_CHOICE_KEY } from "./table/pickProvider";

const provider = (name: string): Eip1193Provider => ({ request: async () => name });

/** A browser window where each wallet announces itself over EIP-6963 when asked; `ethereum` is whoever won the race. */
function fakeWindow(announced: Record<string, Eip1193Provider>, ethereum?: Eip1193Provider) {
  const listeners: ((e: Event) => void)[] = [];
  return {
    ethereum,
    addEventListener: (_: string, l: (e: Event) => void) => void listeners.push(l),
    removeEventListener: () => undefined,
    dispatchEvent: () => {
      for (const [rdns, p] of Object.entries(announced)) {
        const event = Object.assign(new Event("eip6963:announceProvider"), { detail: { info: { uuid: rdns, name: rdns, icon: "", rdns }, provider: p } });
        listeners.forEach((l) => l(event));
      }
      return true;
    },
  };
}

const memory = (initial: Record<string, string> = {}) => {
  const data = { ...initial };
  return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
};

describe("resolveWallet, the one provider choice behind /login and the table", () => {
  const metaMask = provider("metamask");
  const uniswap = provider("uniswap");
  const announced = { "org.uniswap.app": uniswap, "io.metamask": metaMask };

  it("takes MetaMask even when another extension holds window.ethereum", async () => {
    const found = await resolveWallet(fakeWindow(announced, uniswap) as never, memory());
    expect(found.provider).toBe(metaMask);
    expect(found.wallets.map((w) => w.info.rdns).sort()).toEqual(["io.metamask", "org.uniswap.app"]);
  });

  it("takes the wallet the player chose, remembered by rdns, over MetaMask", async () => {
    const store = memory();
    rememberWalletChoice("org.uniswap.app", store);
    expect(store.getItem(WALLET_CHOICE_KEY)).toBe("org.uniswap.app");
    const found = await resolveWallet(fakeWindow(announced, metaMask) as never, store);
    expect(found.provider).toBe(uniswap);
  });

  it("ignores a remembered wallet that is no longer installed", async () => {
    const found = await resolveWallet(fakeWindow(announced) as never, memory({ [WALLET_CHOICE_KEY]: "com.gone" }));
    expect(found.provider).toBe(metaMask);
  });

  it("reports no provider when no wallet is installed", async () => {
    const found = await resolveWallet(fakeWindow({}) as never, memory());
    expect(found.provider).toBeNull();
  });
});
