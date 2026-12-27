import { renderHook, act } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Eip1193Provider } from "../wallet";
import { LEDGER } from "./fixtures";
import { CONFIG } from "./fixtures";
import { NETWORK_UPDATE_WAIT_MS, offerNetworkUpdate } from "./readClient";
import { NO_CHAIN_ANSWER_MESSAGE, targetProblem, viewProbes, wrongChainMessage, WRONG_TARGET_MESSAGE } from "./txGuard";
import { useTxList } from "./useTxList";

/** A wallet whose chain id and contract code the test controls; it records what it was asked to send. */
function wallet(chainIdHex: string, code: string | null) {
  const sent: string[] = [];
  const provider: Eip1193Provider = {
    async request({ method }) {
      if (method === "eth_chainId") return chainIdHex;
      if (method === "eth_getCode") return code;
      if (method === "eth_sendTransaction") {
        sent.push(method);
        return "0x" + "ab".repeat(32);
      }
      if (method === "eth_getTransactionReceipt") return { status: "0x1" };
      throw new Error(`unexpected ${method}`);
    },
  };
  return { provider, sent };
}

describe("targetProblem", () => {
  it("passes when the wallet is on the table's chain and the target has code", async () => {
    expect(await targetProblem(wallet("0x7e1", "0x6080").provider, 2017, LEDGER)).toBeNull();
  });

  it("refuses when the wallet is on another chain", async () => {
    expect(await targetProblem(wallet("0x1", "0x6080").provider, 2017, LEDGER)).toBe(wrongChainMessage(1, 2017));
    // Also when the public endpoint has the contract: that says nothing about the wallet's own network.
    expect(await targetProblem(wallet("0x1", "0x").provider, 2017, LEDGER, {}, wallet("0x7e1", "0x6080").provider)).toBe(wrongChainMessage(1, 2017));
  });

  it("refuses when the target address has no code on the wallet's chain", async () => {
    expect(await targetProblem(wallet("0x7e1", "0x").provider, 2017, LEDGER)).toBe(WRONG_TARGET_MESSAGE);
  });

  it("refuses when the table's chain is unknown or the wallet cannot answer", async () => {
    expect(await targetProblem(wallet("0x7e1", "0x6080").provider, null, LEDGER)).toBe(WRONG_TARGET_MESSAGE);
    const broken: Eip1193Provider = { request: async () => Promise.reject(new Error("down")) };
    expect(await targetProblem(broken, 2017, LEDGER)).toBe(NO_CHAIN_ANSWER_MESSAGE);
  });

  it.each([["an empty answer", "0x"], ["no answer", null]])("asks the public endpoint when the wallet's node gives %s about the contract", async (_name, code) => {
    const publicNode = wallet("0x7e1", "0x6080").provider;
    expect(await targetProblem(wallet("0x7e1", code).provider, 2017, LEDGER, {}, publicNode)).toBeNull();
  });

  it("refuses when the wallet changes network while the public endpoint is asked", async () => {
    let reads = 0;
    const moving: Eip1193Provider = { request: async ({ method }) => (method === "eth_chainId" ? (++reads === 1 ? "0x7e1" : "0x1") : "0x") };
    expect(await targetProblem(moving, 2017, LEDGER, {}, wallet("0x7e1", "0x6080").provider)).toBe(wrongChainMessage(1, 2017));
  });

  it("asks the public endpoint when the wallet never answers about the contract", async () => {
    vi.useFakeTimers();
    try {
      const silent: Eip1193Provider = { request: ({ method }) => (method === "eth_chainId" ? Promise.resolve("0x7e1") : new Promise(() => undefined)) };
      const problem = targetProblem(silent, 2017, LEDGER, viewProbes(CONFIG), wallet("0x7e1", "0x6080").provider);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await problem).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("runs the repair only for a wallet on the right chain whose node is blind while the public endpoint is not", async () => {
    const publicNode = wallet("0x7e1", "0x6080").provider;
    const repair = vi.fn(async () => undefined);
    expect(await targetProblem(wallet("0x7e1", "0x6080").provider, 2017, LEDGER, {}, publicNode, repair)).toBeNull();
    expect(await targetProblem(wallet("0x1", "0x").provider, 2017, LEDGER, {}, publicNode, repair)).toBe(wrongChainMessage(1, 2017));
    expect(await targetProblem(wallet("0x7e1", "0x").provider, 2017, LEDGER, {}, wallet("0x7e1", "0x").provider, repair)).toBe(WRONG_TARGET_MESSAGE);
    expect(repair).not.toHaveBeenCalled();
    expect(await targetProblem(wallet("0x7e1", "0x").provider, 2017, LEDGER, {}, publicNode, repair)).toBeNull();
    expect(repair).toHaveBeenCalledTimes(1);
  });

  it("goes on when the repair fails, and reads the wallet's network after it", async () => {
    const publicNode = wallet("0x7e1", "0x6080").provider;
    expect(await targetProblem(wallet("0x7e1", "0x").provider, 2017, LEDGER, {}, publicNode, async () => Promise.reject(new Error("refused")))).toBeNull();
    let chain = "0x7e1";
    const moved: Eip1193Provider = { request: async ({ method }) => (method === "eth_chainId" ? chain : "0x") };
    const repair = async (): Promise<void> => {
      chain = "0x1";
    };
    expect(await targetProblem(moved, 2017, LEDGER, {}, publicNode, repair)).toBe(wrongChainMessage(1, 2017));
  });

  it("refuses when neither the wallet nor the public endpoint shows the contract", async () => {
    expect(await targetProblem(wallet("0x7e1", "0x").provider, 2017, LEDGER, {}, wallet("0x7e1", "0x").provider)).toBe(WRONG_TARGET_MESSAGE);
  });

  it.each(["7e1", "0x07e1", 2017])("reads the chain id %s as 2017", async (id) => {
    expect(await targetProblem(wallet(id as string, "0x6080").provider, 2017, LEDGER)).toBeNull();
  });

  it("waits a moment for a wallet that still reports the old network after a switch", async () => {
    let reads = 0;
    const slow: Eip1193Provider = { request: async ({ method }) => (method === "eth_chainId" ? (++reads < 3 ? "0x1" : "0x7e1") : "0x6080") };
    expect(await targetProblem(slow, 2017, LEDGER)).toBeNull();
  });
});

describe("a wallet that does not serve eth_getCode", () => {
  const probes = viewProbes(CONFIG);
  const noGetCode = (viewAnswer: string): Eip1193Provider => ({
    async request({ method }) {
      if (method === "eth_chainId") return "0x7e1";
      if (method === "eth_getCode") throw new Error("this wallet does not serve eth_getCode");
      if (method === "eth_call") return viewAnswer;
      throw new Error(`unexpected ${method}`);
    },
  });

  it("is asked a view of the contract instead, and passes when the contract answers", async () => {
    expect(await targetProblem(noGetCode("0x" + "00".repeat(32)), 2017, LEDGER, probes)).toBeNull();
  });

  it("refuses when the view answers with nothing, and when there is no probe for the target", async () => {
    expect(await targetProblem(noGetCode("0x"), 2017, LEDGER, probes)).toBe(WRONG_TARGET_MESSAGE);
    expect(await targetProblem(noGetCode("0x" + "00".repeat(32)), 2017, "0x00000000000000000000000000000000000000ff", probes)).toBe(WRONG_TARGET_MESSAGE);
  });
});

describe("useTxList with a phone wallet whose node does not show the contract", () => {
  it("sends the deposit, because the page's read client shows it", async () => {
    const w = wallet("0x7e1", "0x");
    const { result } = renderHook(() => useTxList(w.provider, "0x00000000000000000000000000000000000000d4", () => undefined, async () => true, 2017, {}, wallet("0x7e1", "0x6080").provider));
    let ok = false;
    await act(async () => {
      ok = await result.current.run("Add TEL", { to: LEDGER, data: "0x1234", value: 1n });
    });
    expect(ok).toBe(true);
    expect(w.sent).toHaveLength(1);
  });
});

describe("useTxList with a wallet whose saved connection to the chain does not answer", () => {
  it("asks the wallet to update the network to the preset's connection, then sends", async () => {
    const asked: { method: string; params?: unknown[] }[] = [];
    const blind: Eip1193Provider = {
      async request({ method, params }) {
        if (method === "eth_chainId") return "0x7e1";
        if (method === "eth_getCode") return "0x";
        // The deposit's balance question (walletFunds.test.ts) is not what this test is about.
        if (method === "eth_getBalance") return "0x0";
        asked.push({ method, params: params as unknown[] | undefined });
        if (method === "wallet_addEthereumChain") return null;
        if (method === "eth_sendTransaction") return "0x" + "ab".repeat(32);
        throw new Error(`unexpected ${method}`);
      },
    };
    const reader = wallet("0x7e1", "0x6080").provider;
    const { result } = renderHook(() => useTxList(blind, "0x00000000000000000000000000000000000000d4", () => undefined, async () => true, 2017, {}, reader));
    await act(async () => {
      await result.current.run("Add TEL", { to: LEDGER, data: "0x1234", value: 1n });
    });
    expect(asked.map((a) => a.method)).toEqual(["wallet_addEthereumChain", "eth_sendTransaction"]);
    expect(asked[0]!.params).toMatchObject([{ chainId: "0x7e1", rpcUrls: ["https://rpc.adiri.tel"], nativeCurrency: { symbol: "TEL", decimals: 18 } }]);
  });

  it("asks for no update when the wallet's own node shows the contract", async () => {
    const asked: string[] = [];
    const fine: Eip1193Provider = {
      async request({ method }) {
        asked.push(method);
        return method === "eth_chainId" ? "0x7e1" : method === "eth_getCode" ? "0x6080" : "0x" + "ab".repeat(32);
      },
    };
    const { result } = renderHook(() => useTxList(fine, "0x00000000000000000000000000000000000000d4", () => undefined, async () => true, 2017, {}, wallet("0x7e1", "0x6080").provider));
    await act(async () => {
      await result.current.run("Withdraw", { to: LEDGER, data: "0x1234" });
    });
    expect(asked).not.toContain("wallet_addEthereumChain");
    expect(asked).toContain("eth_sendTransaction");
  });
});

describe("offerNetworkUpdate", () => {
  const asking = (answer: () => Promise<unknown>) => {
    const asked: string[] = [];
    const provider: Eip1193Provider = { request: async ({ method }) => (void asked.push(method), answer()) };
    return { provider, asked };
  };

  it("asks a wallet once for the life of the page, also after a refusal", async () => {
    const w = asking(async () => Promise.reject(Object.assign(new Error("declined"), { code: 4001 })));
    await offerNetworkUpdate(w.provider, 2017);
    await offerNetworkUpdate(w.provider, 2017);
    expect(w.asked).toEqual(["wallet_addEthereumChain"]);
  });

  it("gives two presses the same request, and lets both go on when the wallet never answers", async () => {
    vi.useFakeTimers();
    try {
      const w = asking(() => new Promise(() => undefined));
      let done = 0;
      void offerNetworkUpdate(w.provider, 2017).then(() => done++);
      void offerNetworkUpdate(w.provider, 2017).then(() => done++);
      await vi.advanceTimersByTimeAsync(NETWORK_UPDATE_WAIT_MS - 1000);
      expect(done).toBe(0);
      await vi.advanceTimersByTimeAsync(2000);
      expect(done).toBe(2);
      expect(w.asked).toEqual(["wallet_addEthereumChain"]);
      expect(NETWORK_UPDATE_WAIT_MS).toBeLessThan(3 * 60 * 1000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks nothing for a chain without a preset", async () => {
    const w = asking(async () => null);
    await offerNetworkUpdate(w.provider, 999_999);
    expect(w.asked).toEqual([]);
  });
});

describe("useTxList sends nothing when the guard refuses", () => {
  const call = { to: LEDGER, data: "0x1234" as const, value: 1n };

  async function attempt(chainIdHex: string, code: string | null) {
    const w = wallet(chainIdHex, code);
    const { result } = renderHook(() => useTxList(w.provider, "0x00000000000000000000000000000000000000d4", () => undefined, async () => true, 2017));
    let ok = true;
    await act(async () => {
      ok = await result.current.run("Add TEL", call);
    });
    return { ok, sent: w.sent, rows: result.current.txs };
  }

  it("sends the transaction on the right chain with a contract there", async () => {
    const r = await attempt("0x7e1", "0x6080");
    expect(r.ok).toBe(true);
    expect(r.sent).toHaveLength(1);
  });

  it("sends nothing and says so on the wrong chain", async () => {
    const r = await attempt("0x1", "0x6080");
    expect(r.ok).toBe(false);
    expect(r.sent).toHaveLength(0);
    expect(r.rows[0]).toMatchObject({ status: "failed", message: wrongChainMessage(1, 2017) });
  });

  it("sends nothing and says so when the contract has no code", async () => {
    const r = await attempt("0x7e1", "0x");
    expect(r.ok).toBe(false);
    expect(r.sent).toHaveLength(0);
    expect(r.rows[0]).toMatchObject({ status: "failed", message: WRONG_TARGET_MESSAGE });
  });
});
