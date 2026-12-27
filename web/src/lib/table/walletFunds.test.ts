import { renderHook, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAS_MARGIN_WEI } from "../onboarding/steps";
import { setDisplayChain } from "../unit";
import { REJECTED_MESSAGE, type Eip1193Provider } from "../wallet";
import type { CallData } from "./chain";
import { LEDGER } from "./fixtures";
import { targetProblem, wrongChainMessage } from "./txGuard";
import { useTxList } from "./useTxList";

const ACCOUNT = "0x00000000000000000000000000000000000000d4";
const TEL = 10n ** 18n;
const VALUE = TEL / 500n;
const NEED = VALUE + GAS_MARGIN_WEI;
const hex = (wei: bigint): string => `0x${wei.toString(16)}`;

const WAY_OUT = "open your wallet's home screen, choose Telcoin Adiri Testnet, pull down to refresh until it shows the TEL, and try again.";
const SAME = `Nothing was sent. If your wallet said there are not enough funds: the network shows 10,000,000 chips (1.00 TEL) in this account, which is enough. Open your wallet's home screen, choose Telcoin Adiri Testnet, pull down to refresh until it shows the TEL, and try again.`;
const DIFFERENT = `Nothing was sent. Your wallet app read a different balance than the network, which shows 10,000,000 chips (1.00 TEL) in this account, enough for this. If your wallet said there are not enough funds, ${WAY_OUT}`;
const NONE = `Nothing was sent. Your wallet app gave no balance, while the network shows 10,000,000 chips (1.00 TEL) in this account, enough for this. If your wallet said there are not enough funds, ${WAY_OUT}`;

/** A wallet with the given balance answer ("silent" never answers); it records what it was asked. */
function wallet(balance: bigint | "silent" | "refuses", options: { rejects?: boolean; code?: string } = {}) {
  const asked: string[] = [];
  const provider: Eip1193Provider = {
    async request({ method }) {
      asked.push(method);
      if (method === "eth_chainId") return "0x7e1";
      if (method === "eth_getCode") return options.code ?? "0x6080";
      if (method === "eth_getBalance") {
        if (balance === "silent") return new Promise(() => undefined);
        if (balance === "refuses") throw new Error("not served");
        return hex(balance);
      }
      if (method === "wallet_addEthereumChain") return null;
      if (method === "eth_sendTransaction") {
        if (options.rejects) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
        return "0x" + "ab".repeat(32);
      }
      if (method === "eth_getTransactionReceipt") return { status: "0x1" };
      throw new Error(`unexpected ${method}`);
    },
  };
  const count = (method: string): number => asked.filter((m) => m === method).length;
  return { provider, asked, count };
}

const deposit: CallData = { to: LEDGER, data: "0x1234", value: VALUE };

function page(provider: Eip1193Provider, reader: Eip1193Provider | null) {
  return renderHook(() => useTxList(provider, ACCOUNT, () => undefined, async () => true, 2017, {}, reader));
}

async function send(provider: Eip1193Provider, reader: Eip1193Provider | null, call: CallData = deposit, label = "Add chips") {
  const { result } = page(provider, reader);
  await act(async () => {
    await result.current.run(label, call);
  });
  return result.current.txs[0]!;
}

beforeEach(() => setDisplayChain(2017));
afterEach(() => setDisplayChain(null));

describe("a deposit when the wallet reads a lower balance than the network", () => {
  it("updates the network once, then sends", async () => {
    const w = wallet(0n);
    const row = await send(w.provider, wallet(TEL).provider);
    expect(w.asked.indexOf("wallet_addEthereumChain")).toBeLessThan(w.asked.indexOf("eth_sendTransaction"));
    expect(w.count("wallet_addEthereumChain")).toBe(1);
    expect(w.count("eth_sendTransaction")).toBe(1);
    expect(row).toMatchObject({ status: "included", message: null });
  });

  it("does the same for a wallet that gives no balance", async () => {
    const w = wallet("refuses");
    await send(w.provider, wallet(TEL).provider);
    expect(w.count("wallet_addEthereumChain")).toBe(1);
    expect(w.count("eth_sendTransaction")).toBe(1);
  });

  it("does not hold the send past the answer limit for a wallet that never answers", async () => {
    vi.useFakeTimers();
    try {
      const w = wallet("silent");
      const { result } = page(w.provider, wallet(TEL).provider);
      let done: Promise<boolean> | undefined;
      await act(async () => {
        done = result.current.run("Add chips", deposit);
        await vi.advanceTimersByTimeAsync(3900);
      });
      expect(w.count("eth_sendTransaction")).toBe(0);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(w.count("eth_sendTransaction")).toBe(1);
      expect(await done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says after a rejection that the wallet read a different balance", async () => {
    const row = await send(wallet(0n, { rejects: true }).provider, wallet(TEL).provider);
    expect(row).toMatchObject({ status: "failed", message: DIFFERENT });
  });

  it("says after a rejection that the wallet gave no balance", async () => {
    const row = await send(wallet("refuses", { rejects: true }).provider, wallet(TEL).provider);
    expect(row.message).toBe(NONE);
  });
});

describe("a deposit when both balances are enough", () => {
  it("explains a rejection without telling a player who declined that something is wrong", async () => {
    const w = wallet(TEL, { rejects: true });
    const row = await send(w.provider, wallet(TEL).provider);
    expect(row).toMatchObject({ status: "failed", message: SAME });
    expect(w.count("wallet_addEthereumChain")).toBe(0);
  });

  it("is sent with no extra text", async () => {
    const w = wallet(NEED);
    const row = await send(w.provider, wallet(TEL).provider);
    expect(row).toMatchObject({ status: "included", message: null });
    expect(w.count("wallet_addEthereumChain")).toBe(0);
  });
});

describe("the public balance at the edge of the deposit and its fee", () => {
  it.each([
    ["counts as enough exactly there", NEED, 1],
    ["does not count one wei below", NEED - 1n, 0],
  ])("%s", async (_name, shown, repairs) => {
    const w = wallet(0n, { rejects: true });
    const row = await send(w.provider, wallet(shown).provider);
    expect(w.count("wallet_addEthereumChain")).toBe(repairs);
    expect(row.message === REJECTED_MESSAGE).toBe(repairs === 0);
  });
});

describe("a wallet that is still switching networks", () => {
  it("is asked for no balance until it reports the table's chain", async () => {
    const asked: string[] = [];
    let reads = 0;
    const w = wallet(TEL);
    const switching: Eip1193Provider = {
      async request(args) {
        const answer = args.method === "eth_chainId" ? (++reads < 3 ? "0x1" : "0x7e1") : await w.provider.request(args);
        asked.push(args.method === "eth_chainId" ? `chain ${String(answer)}` : args.method);
        return answer;
      },
    };
    const reader = wallet(TEL);
    await send(switching, reader.provider);
    expect(asked.slice(0, 3)).toEqual(["chain 0x1", "chain 0x1", "chain 0x7e1"]);
    expect(asked.filter((m) => m === "eth_getBalance")).toHaveLength(1);
    expect(reader.count("eth_getBalance")).toBe(1);
  });

  it("is asked for no balance at all when it stays on another chain", async () => {
    const w = wallet(TEL);
    const other: Eip1193Provider = { request: async (args) => (args.method === "eth_chainId" ? "0x1" : w.provider.request(args)) };
    const reader = wallet(TEL);
    const row = await send(other, reader.provider);
    expect(row.message).toBe(wrongChainMessage(1, 2017));
    expect(w.count("eth_getBalance") + reader.count("eth_getBalance")).toBe(0);
  });
});

describe("the balance check changes nothing", () => {
  it("when the network shows less than the deposit and its fee", async () => {
    const w = wallet(0n, { rejects: true });
    const row = await send(w.provider, wallet(NEED - 1n).provider);
    expect(row.message).toBe(REJECTED_MESSAGE);
    expect(w.count("wallet_addEthereumChain")).toBe(0);
  });

  it("when there is no public reader", async () => {
    const w = wallet(0n, { rejects: true });
    const row = await send(w.provider, null);
    expect(row.message).toBe(REJECTED_MESSAGE);
    expect(w.count("eth_getBalance")).toBe(0);
  });

  it("for a withdrawal, which reads no balance", async () => {
    const w = wallet(0n, { rejects: true });
    const reader = wallet(TEL);
    const row = await send(w.provider, reader.provider, { to: LEDGER, data: "0x1234" }, "Withdraw");
    expect(row.message).toBe(REJECTED_MESSAGE);
    expect(w.count("eth_getBalance") + reader.count("eth_getBalance")).toBe(0);
  });
});

describe("one repair for each send", () => {
  it("is run once when the wallet shows neither the contract nor the balance", async () => {
    const w = wallet(0n, { code: "0x" });
    const reader = wallet(TEL).provider;
    const repair = vi.fn(async () => undefined);
    expect(await targetProblem(w.provider, 2017, LEDGER, {}, reader, repair, () => Promise.resolve(true))).toBeNull();
    expect(repair).toHaveBeenCalledTimes(1);
  });

  it("is followed by a fresh read of the wallet's network", async () => {
    let chain = "0x7e1";
    const moved: Eip1193Provider = { request: async ({ method }) => (method === "eth_chainId" ? chain : "0x6080") };
    const repair = async (): Promise<void> => {
      chain = "0x1";
    };
    expect(await targetProblem(moved, 2017, LEDGER, {}, wallet(TEL).provider, repair, () => Promise.resolve(true))).toBe(wrongChainMessage(1, 2017));
  });
});
