import { describe, expect, it, vi } from "vitest";
import { disconnectWallet, isWalletReconnecting, RECONNECT_GRACE_MS, reconnectWallet, REJECTED_MESSAGE, rememberWalletChoice, resolveWallet, walletErrorText, type Eip1193Provider } from "./wallet";
import { WALLET_CHOICE_KEY } from "./table/pickProvider";

const provider = (name: string): Eip1193Provider => ({ request: async () => name });

describe("reconnectWallet", () => {
  it("is marked as reconnecting only while the site is disconnected, so the table does not take the empty account list for a sign-out", async () => {
    const seen: Record<string, boolean> = {};
    const wallet: Eip1193Provider = {
      request: async ({ method }) => {
        seen[method] = isWalletReconnecting(wallet);
        return method === "eth_requestAccounts" ? ["0xabc"] : method === "eth_chainId" ? "0x7e1" : null;
      },
    };
    const { accounts } = await reconnectWallet(wallet);
    expect(accounts).toEqual(["0xabc"]);
    expect(seen).toEqual({ eth_chainId: false, wallet_revokePermissions: true, eth_requestAccounts: true });
    expect(isWalletReconnecting(wallet)).toBe(false);
  });

  it("stops counting as reconnecting when the connection prompt is left unanswered", async () => {
    let began = 0;
    const wallet: Eip1193Provider = {
      request: ({ method }) => {
        if (method !== "eth_requestAccounts") return Promise.resolve(null);
        began = Date.now();
        return new Promise(() => undefined);
      },
    };
    void reconnectWallet(wallet);
    await vi.waitFor(() => expect(began).toBeGreaterThan(0));
    expect(isWalletReconnecting(wallet, began + RECONNECT_GRACE_MS - 1000)).toBe(true);
    expect(isWalletReconnecting(wallet, began + RECONNECT_GRACE_MS + 1000)).toBe(false);
  });

  it("is no longer marked after the player refuses the connection", async () => {
    const wallet: Eip1193Provider = {
      request: async ({ method }) => {
        if (method === "eth_requestAccounts") throw { code: 4001, message: "User rejected the request." };
        return null;
      },
    };
    await expect(reconnectWallet(wallet)).rejects.toMatchObject({ code: 4001 });
    expect(isWalletReconnecting(wallet)).toBe(false);
  });
});

describe("disconnectWallet", () => {
  it("revokes the site's account permission and does not ask for an account again", async () => {
    const calls: string[] = [];
    const wallet: Eip1193Provider = {
      request: async ({ method }) => {
        calls.push(method);
        return null;
      },
    };
    expect(await disconnectWallet(wallet)).toBe("revoked");
    expect(calls).toEqual(["wallet_revokePermissions"]);
    expect(isWalletReconnecting(wallet)).toBe(false);
  });

  it("says the wallet cannot revoke when that call is missing", async () => {
    const wallet: Eip1193Provider = {
      request: async () => {
        throw { code: -32601, message: "no such method" };
      },
    };
    expect(await disconnectWallet(wallet)).toBe("unsupported");
  });

  it("passes on the player's refusal to disconnect", async () => {
    const wallet: Eip1193Provider = {
      request: async () => {
        throw { code: 4001, message: "User rejected the request." };
      },
    };
    await expect(disconnectWallet(wallet)).rejects.toMatchObject({ code: 4001 });
    expect(isWalletReconnecting(wallet)).toBe(false);
  });
});

describe("walletErrorText, what the page says when a wallet refuses", () => {
  const FALLBACK = "Sign-in failed. Please try again.";

  it("says the player declined for code 4001, whatever shape the error has", () => {
    expect(walletErrorText({ code: 4001, message: "User rejected the request." }, FALLBACK)).toBe(REJECTED_MESSAGE);
    expect(walletErrorText(Object.assign(new Error("rejected"), { code: 4001 }), FALLBACK)).toBe(REJECTED_MESSAGE);
  });

  it("shows the wallet's own reason and code when the error is a plain object, as MetaMask's are", () => {
    expect(walletErrorText({ code: -32002, message: "Request of type 'personal_sign' already pending." }, FALLBACK)).toBe(
      "Your wallet refused: Request of type 'personal_sign' already pending. (code -32002)",
    );
  });

  it("shows the wallet's reason without a code when it gives none", () => {
    expect(walletErrorText({ message: "Unsupported" }, FALLBACK)).toBe("Your wallet refused: Unsupported");
  });

  it("keeps an ordinary error's message, and falls back when there is nothing to show", () => {
    expect(walletErrorText(new Error("Your wallet did not share an account."), FALLBACK)).toBe("Your wallet did not share an account.");
    expect(walletErrorText({ code: -32603 }, FALLBACK)).toBe(`${FALLBACK} (code -32603)`);
    expect(walletErrorText("boom", FALLBACK)).toBe(FALLBACK);
    expect(walletErrorText(null, FALLBACK)).toBe(FALLBACK);
  });

  it("cuts a very long reason", () => {
    const text = walletErrorText({ message: "x".repeat(500) }, FALLBACK);
    expect(text.length).toBeLessThanOrEqual(240);
  });
});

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
