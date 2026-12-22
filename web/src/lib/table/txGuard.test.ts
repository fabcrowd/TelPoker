import { renderHook, act } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Eip1193Provider } from "../wallet";
import { LEDGER } from "./fixtures";
import { CONFIG } from "./fixtures";
import { targetProblem, viewProbes, WRONG_TARGET_MESSAGE } from "./txGuard";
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
    expect(await targetProblem(wallet("0x1", "0x6080").provider, 2017, LEDGER)).toBe(WRONG_TARGET_MESSAGE);
  });

  it("refuses when the target address has no code on the wallet's chain", async () => {
    expect(await targetProblem(wallet("0x7e1", "0x").provider, 2017, LEDGER)).toBe(WRONG_TARGET_MESSAGE);
  });

  it("refuses when the table's chain is unknown or the wallet cannot answer", async () => {
    expect(await targetProblem(wallet("0x7e1", "0x6080").provider, null, LEDGER)).toBe(WRONG_TARGET_MESSAGE);
    const broken: Eip1193Provider = { request: async () => Promise.reject(new Error("down")) };
    expect(await targetProblem(broken, 2017, LEDGER)).toBe(WRONG_TARGET_MESSAGE);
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
    expect(r.rows[0]).toMatchObject({ status: "failed", message: WRONG_TARGET_MESSAGE });
  });

  it("sends nothing and says so when the contract has no code", async () => {
    const r = await attempt("0x7e1", "0x");
    expect(r.ok).toBe(false);
    expect(r.sent).toHaveLength(0);
    expect(r.rows[0]).toMatchObject({ status: "failed", message: WRONG_TARGET_MESSAGE });
  });
});
