import type { Page } from "@playwright/test";
import { authorizeSessionKeyTypedData, pokerDomain } from "@telcoinpoker/shared";
import { encodeFunctionData, getTypesForEIP712Domain, recoverTypedDataAddress, serializeTypedData, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { loadAllArtifacts } from "../../src/table/artifacts.js";
import { PlayerWallet } from "../../src/table/browser/walletBridge.js";
import { RunLog, type Actor } from "../../src/table/chain.js";

type Ask = (method: string, params: unknown[]) => Promise<unknown>;

/** The wallet as the page reaches it, with a node that echoes every request unless the test gives its own. */
async function installed({ publicClient = { request: async (r: unknown) => r }, rig = {} }: { publicClient?: object; rig?: object } = {}): Promise<{ ask: Ask; wallet: PlayerWallet }> {
  const actor = { signer: { publicClient, guard: (fn: () => unknown) => fn() }, rig } as unknown as Actor;
  const wallet = new PlayerWallet(actor, {} as PrivateKeyAccount, new RunLog());
  let ask: Ask | undefined;
  await wallet.install({ exposeFunction: async (_: string, fn: Ask) => void (ask = fn), addInitScript: async () => undefined } as unknown as Page);
  return { ask: ask as Ask, wallet };
}

describe("the reads the injected wallet passes to the node", () => {
  it.each(["eth_call", "eth_getBlockByNumber", "eth_getTransactionByHash", "eth_getTransactionCount"])("%s goes through unchanged", async (method) => {
    const { ask } = await installed();
    expect(await ask(method, ["latest", false])).toEqual({ ok: true, result: { method, params: ["latest", false] } });
  });

  it("refuses a method it does not serve to the page only: it is no failure of the run", async () => {
    const { ask, wallet } = await installed();
    expect(await ask("eth_sign", [])).toEqual({ ok: false, code: 4001, message: "this wallet does not serve eth_sign" });
    expect(wallet.failures).toEqual([]);
  });
});

describe("the direct claim's one signature", () => {
  it("serves eth_getCode, by which the page tells an ordinary account from a contract", async () => {
    const { ask } = await installed();
    expect(await ask("eth_getCode", ["0x1", "latest"])).toEqual({ ok: true, result: { method: "eth_getCode", params: ["0x1", "latest"] } });
  });

  it("signs eth_signTypedData_v4 as the page writes it, so the server recovers the wallet's address", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const actor = { signer: { publicClient: {}, guard: (fn: () => unknown) => fn() } } as unknown as Actor;
    const wallet = new PlayerWallet(actor, account, new RunLog());
    let ask: Ask | undefined;
    await wallet.install({ exposeFunction: async (_: string, fn: Ask) => void (ask = fn), addInitScript: async () => undefined } as unknown as Page);
    const typed = authorizeSessionKeyTypedData(pokerDomain(2017, `0x${"11".repeat(20)}`), { owner: account.address, key: `0x${"22".repeat(20)}`, expiry: 1_800_000_000n, nonce: 2n ** 200n + 1n, deadline: 1_799_000_000n });
    const request = serializeTypedData({ ...typed, types: { EIP712Domain: getTypesForEIP712Domain({ domain: typed.domain }), ...typed.types } } as unknown as Parameters<typeof serializeTypedData>[0]);
    const answer = (await (ask as Ask)("eth_signTypedData_v4", [account.address, request])) as { ok: boolean; result: Hex };
    expect(answer.ok).toBe(true);
    expect(await recoverTypedDataAddress({ ...typed, signature: answer.result } as unknown as Parameters<typeof recoverTypedDataAddress>[0])).toBe(account.address);
  });
});

describe("the gas limit of a transaction the page sends", () => {
  const HASH = `0x${"ab".repeat(32)}`;
  const LEDGER = `0x${"11".repeat(20)}`;
  const data = encodeFunctionData({ abi: loadAllArtifacts().HandLedger.abi, functionName: "timeout", args: [7n] });

  /** A wallet whose node estimates 100,000 gas, with every estimate counted and every sent gas limit kept. */
  async function sender(): Promise<{ ask: Ask; estimates: () => number; sentGas: unknown[] }> {
    let estimates = 0;
    const sentGas: unknown[] = [];
    const estimateGas = async (): Promise<bigint> => {
      estimates += 1;
      return 100_000n;
    };
    const send = async (tx: { gas: bigint }): Promise<unknown> => {
      sentGas.push(tx.gas);
      return { hash: HASH };
    };
    const { ask } = await installed({ publicClient: { estimateGas }, rig: { refreshFees: async () => undefined, send, confirm: () => new Promise(() => undefined) } });
    return { ask, estimates: () => estimates, sentGas };
  }

  it("is the page's own gas field when it gives one, with no estimate made", async () => {
    const { ask, estimates, sentGas } = await sender();
    expect(await ask("eth_sendTransaction", [{ to: LEDGER, data, gas: "0x7a120" }])).toEqual({ ok: true, result: HASH });
    expect(sentGas).toEqual([500_000n]);
    expect(estimates()).toBe(0);
  });

  it("is the estimate plus half without that field", async () => {
    const { ask, estimates, sentGas } = await sender();
    expect(await ask("eth_sendTransaction", [{ to: LEDGER, data }])).toEqual({ ok: true, result: HASH });
    expect(sentGas).toEqual([150_000n]);
    expect(estimates()).toBe(1);
  });
});
