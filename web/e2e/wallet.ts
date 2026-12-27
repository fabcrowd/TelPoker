import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

/** `window.__testWallet`: the controls of `installWallet`'s wallet. Its state is per page load. */
export interface TestWallet {
  /** Every method asked of the wallet, with its params, in order. */
  requests: { method: string; params: unknown[] }[];
  /** The wallet is now on this chain, and says so (chainChanged). Until the first call it does not serve the chain methods at all. */
  setChain(chainId: string): void;
  /** The wallet now shares these accounts, and says so (accountsChanged). An empty list is a locked wallet. */
  setAccounts(accounts: string[]): void;
  /** The next request of `method` is refused with `error`, as a wallet refuses: a plain `{ code, message }` object. */
  refuseNext(method: string, error: { code: number; message: string }): void;
}

/**
 * The server takes 10 sign-ins and 300 requests a minute from one address, and the whole suite comes from one. Each wallet's API
 * calls name an address of their own in x-forwarded-for, which the API believes from the web server on loopback. Only the test
 * browser does this.
 */
async function ownAddress(page: Page): Promise<void> {
  const address = `10.${[...randomBytes(3)].join(".")}`;
  await page.route("**/api/**", (route) => route.fallback({ headers: { ...route.request().headers(), "x-forwarded-for": address } }));
}

/** Installs a fake EIP-1193 wallet backed by a key held in Node, a fresh one unless given. Call before the first navigation. */
export async function installWallet(page: Page, privateKey?: `0x${string}`): Promise<{ address: string }> {
  await ownAddress(page);
  const account = privateKeyToAccount(privateKey ?? generatePrivateKey());
  await page.exposeFunction("__e2eSign", (message: string) => account.signMessage({ message }));
  await page.addInitScript((address: string) => {
    const w = window as unknown as {
      __e2eSign: (message: string) => Promise<string>;
      ethereum: unknown;
    };
    const decode = (value: string): string => {
      if (!/^0x([0-9a-fA-F]{2})+$/.test(value)) return value;
      const bytes = new Uint8Array(value.slice(2).match(/../g)!.map((b) => parseInt(b, 16)));
      return new TextDecoder().decode(bytes);
    };
    let accounts = [address];
    let chain: string | null = null;
    const refusals: Record<string, { code: number; message: string }[]> = {};
    const listeners: Record<string, ((value: unknown) => void)[]> = {};
    const emit = (event: string, value: unknown): void => (listeners[event] ?? []).forEach((listener) => listener(value));
    const setChain = (chainId: string): void => {
      chain = chainId;
      emit("chainChanged", chainId);
    };
    const control: TestWallet = {
      requests: [],
      setChain,
      setAccounts: (next) => {
        accounts = next;
        emit("accountsChanged", next);
      },
      refuseNext: (method, error) => void (refusals[method] ??= []).push(error),
    };
    (window as unknown as { __testWallet: TestWallet }).__testWallet = control;
    w.ethereum = {
      async request({ method, params }: { method: string; params?: unknown[] }) {
        control.requests.push({ method, params: params ?? [] });
        const refusal = refusals[method]?.shift();
        if (refusal) throw refusal;
        if (method === "eth_requestAccounts" || method === "eth_accounts") return accounts;
        if (method === "personal_sign") return w.__e2eSign(decode(String((params ?? [])[0])));
        if (chain !== null) {
          if (method === "eth_chainId") return chain;
          if (method === "wallet_switchEthereumChain") {
            setChain((params?.[0] as { chainId: string }).chainId);
            return null;
          }
          if (method === "wallet_addEthereumChain") return null;
        }
        throw new Error(`e2e wallet: unsupported method ${method}`);
      },
      on: (event: string, listener: (value: unknown) => void) => void (listeners[event] ??= []).push(listener),
      removeListener: (event: string, listener: (value: unknown) => void) => {
        listeners[event] = (listeners[event] ?? []).filter((l) => l !== listener);
      },
    };
  }, account.address);
  return { address: account.address };
}

/**
 * A fake wallet with the permission bug of MetaMask mobile 8.18 and later (MetaMask/metamask-mobile issue 40127): a network the site adds,
 * or switches to without a permission for it, is permitted with no account, and signing on it is refused with a plain object. A fresh
 * connection permits the account on every network the wallet knows. Like a real wallet it keeps its state across page loads (sessionStorage),
 * and every method asked of it is listed in `window.__walletCalls`. Call before the first navigation.
 */
export async function installMobileBugWallet(page: Page, options: { canReconnect?: boolean } = {}): Promise<{ address: string }> {
  await ownAddress(page);
  const account = privateKeyToAccount(generatePrivateKey());
  await page.exposeFunction("__e2eMobileSign", (message: string) => account.signMessage({ message }));
  await page.addInitScript(
    ({ address, canReconnect }: { address: string; canReconnect: boolean }) => {
      const w = window as unknown as {
        __e2eMobileSign: (message: string) => Promise<string>;
        __walletCalls: string[];
        ethereum: unknown;
      };
      const KEY = "__e2eMobileWallet";
      const saved = sessionStorage.getItem(KEY);
      const state: { connected: boolean; known: string[]; current: string; permitted: Record<string, string[]>; calls: string[] } = saved
        ? JSON.parse(saved)
        : { connected: false, known: ["0x1"], current: "0x1", permitted: {}, calls: [] };
      w.__walletCalls = state.calls;
      const save = (): void => sessionStorage.setItem(KEY, JSON.stringify(state));
      const decode = (value: string): string => {
        if (!/^0x([0-9a-fA-F]{2})+$/.test(value)) return value;
        const bytes = new Uint8Array(value.slice(2).match(/../g)!.map((b) => parseInt(b, 16)));
        return new TextDecoder().decode(bytes);
      };
      const unavailable = { code: -32601, message: "The method does not exist / is not available." };

      const answer = (method: string, params: unknown[]): unknown => {
        const chainId = (params[0] as { chainId?: string } | undefined)?.chainId ?? "";
        switch (method) {
          case "eth_requestAccounts":
            if (!state.connected) {
              for (const n of state.known) state.permitted[n] = [address];
              state.connected = true;
            }
            return [address];
          case "eth_accounts":
            return state.connected ? [address] : [];
          case "eth_chainId":
            return state.current;
          case "wallet_switchEthereumChain":
            if (!state.known.includes(chainId)) throw { code: 4902, message: "Unrecognized chain ID" };
            state.permitted[chainId] ??= [];
            state.current = chainId;
            return null;
          case "wallet_addEthereumChain":
            if (!state.known.includes(chainId)) state.known.push(chainId);
            state.permitted[chainId] ??= [];
            state.current = chainId;
            return null;
          case "personal_sign": {
            const signer = String(params[1]).toLowerCase();
            const allowed = (state.permitted[state.current] ?? []).some((a) => a.toLowerCase() === signer);
            if (!allowed) throw { code: -32602, message: "Invalid parameters: must provide an Ethereum address." };
            return w.__e2eMobileSign(decode(String(params[0])));
          }
          case "wallet_revokePermissions":
            if (!canReconnect) throw unavailable;
            Object.assign(state, { connected: false, permitted: {}, current: "0x1" });
            return null;
          case "wallet_requestPermissions":
            // With reconnection possible the site revokes first and never gets here.
            if (!canReconnect) throw unavailable;
            break;
        }
        throw new Error(`e2e mobile wallet: unsupported method ${method}`);
      };

      w.ethereum = {
        async request({ method, params }: { method: string; params?: unknown[] }) {
          state.calls.push(method);
          try {
            return await answer(method, params ?? []);
          } finally {
            save();
          }
        },
        // The site listens for account and network changes; this wallet never announces any.
        on: () => undefined,
        removeListener: () => undefined,
      };
    },
    { address: account.address, canReconnect: options.canReconnect !== false },
  );
  return { address: account.address };
}
