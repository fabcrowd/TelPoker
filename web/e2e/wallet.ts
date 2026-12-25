import type { Page } from "@playwright/test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

/** Installs a fake EIP-1193 wallet backed by a key held in Node, a fresh one unless given. Call before the first navigation. */
export async function installWallet(page: Page, privateKey?: `0x${string}`): Promise<{ address: string }> {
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
    w.ethereum = {
      async request({ method, params }: { method: string; params?: unknown[] }) {
        if (method === "eth_requestAccounts" || method === "eth_accounts") return [address];
        if (method === "personal_sign") return w.__e2eSign(decode(String((params ?? [])[0])));
        throw new Error(`e2e wallet: unsupported method ${method}`);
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
