import type { Page } from "@playwright/test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

/** Installs a fake EIP-1193 wallet backed by a fresh key held in Node. Call before the first navigation. */
export async function installWallet(page: Page): Promise<{ address: string }> {
  const account = privateKeyToAccount(generatePrivateKey());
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
