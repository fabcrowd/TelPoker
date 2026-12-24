// A wallet for admin-check.ts, in the style of web/e2e/wallet.ts: injected into the page, with its key held in Node and made
// for this run. It announces itself by EIP-6963, starts on another network without knowing the dashboard's one, and sends
// nothing: it only notes what it was asked to send.
import type { BrowserContext } from "@playwright/test";
import type { PrivateKeyAccount } from "viem/accounts";

export interface SentTransaction {
  from: string;
  to: string;
  data: string;
}

/** Gives the list that fills as the page asks for transactions. Call before the first navigation. */
export async function installWallet(context: BrowserContext, account: PrivateKeyAccount): Promise<SentTransaction[]> {
  const sent: SentTransaction[] = [];
  await context.exposeFunction("__checkSign", (message: string) => account.signMessage({ message }));
  await context.exposeFunction("__checkSend", (transaction: SentTransaction) => void sent.push(transaction));
  // tsx names functions through a helper of its own, which the page does not have and the script below then asks for.
  await context.addInitScript("globalThis.__name = (fn) => fn");
  await context.addInitScript((address: string) => {
    const page = globalThis as unknown as {
      __checkSign: (message: string) => Promise<string>;
      __checkSend: (transaction: unknown) => Promise<void>;
      ethereum: unknown;
      addEventListener(name: string, listener: () => void): void;
      dispatchEvent(event: unknown): void;
      CustomEvent: new (name: string, options: { detail: unknown }) => unknown;
    };
    const decode = (value: string): string => new TextDecoder().decode(new Uint8Array(value.slice(2).match(/../g)!.map((b) => parseInt(b, 16))));
    let chain = "0x1";
    const known = [chain];
    const provider = {
      async request({ method, params }: { method: string; params?: unknown[] }) {
        const first = (params ?? [])[0];
        switch (method) {
          case "eth_requestAccounts":
            return [address];
          case "eth_chainId":
            return chain;
          case "personal_sign":
            return page.__checkSign(decode(String(first)));
          case "wallet_switchEthereumChain": {
            const { chainId } = first as { chainId: string };
            if (!known.includes(chainId)) throw { code: 4902, message: "Unrecognized chain ID" };
            chain = chainId;
            return null;
          }
          case "wallet_addEthereumChain":
            chain = (first as { chainId: string }).chainId;
            known.push(chain);
            return null;
          case "eth_sendTransaction":
            await page.__checkSend(first);
            return `0x${"ab".repeat(32)}`;
        }
        throw new Error(`check wallet: unsupported method ${method}`);
      },
    };
    page.ethereum = provider;
    page.addEventListener("eip6963:requestProvider", () => page.dispatchEvent(new page.CustomEvent("eip6963:announceProvider", { detail: { info: { uuid: "check", name: "Check wallet" }, provider } })));
  }, account.address);
  return sent;
}
