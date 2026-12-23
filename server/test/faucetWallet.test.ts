// The real faucet wallet signs against a stubbed JSON-RPC node: no network, no port.
import { keccak256, parseEther, parseTransaction, type Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFaucetWallet } from "../src/faucet/wallet";
import { chainFor } from "../src/table/viemTransport";
import { addr, testConfig } from "./helpers";

interface RpcCall {
  id: number;
  method: string;
}

const ANSWERS: Record<string, unknown> = {
  eth_chainId: "0x2db",
  eth_getTransactionCount: "0x5",
  eth_maxPriorityFeePerGas: "0x1",
  eth_gasPrice: "0x7",
  eth_estimateGas: "0xf4240",
  eth_getBlockByNumber: { baseFeePerGas: "0x7", number: "0x1", timestamp: "0x1", transactions: [] },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("faucet wallet", () => {
  it("signs a claim with the fixed gas of a plain transfer and never asks for an estimate", async () => {
    const methods: string[] = [];
    const answer = (call: RpcCall): object => {
      methods.push(call.method);
      const result = ANSWERS[call.method];
      return result === undefined ? { id: call.id, jsonrpc: "2.0", error: { code: -32601, message: "no such method" } } : { id: call.id, jsonrpc: "2.0", result };
    };
    vi.stubGlobal("fetch", async (_url: unknown, init: { body: string }) => {
      const body = JSON.parse(init.body) as RpcCall | RpcCall[];
      const reply = Array.isArray(body) ? body.map(answer) : answer(body);
      return new Response(JSON.stringify(reply), { headers: { "content-type": "application/json" } });
    });
    const network = testConfig().telcoin.network;
    const wallet = createFaucetWallet({ chain: chainFor(network, "http://node.invalid"), rpcUrl: "http://node.invalid", privateKey: generatePrivateKey(), receiptTimeoutMs: 10, pollMs: 1 });
    const signed = await wallet.prepare(addr(1), parseEther("0.005"));
    const transfer = parseTransaction(signed.serialized as Hex);
    expect([transfer.gas, transfer.nonce, signed.nonce, signed.hash]).toEqual([21_000n, 5, 5, keccak256(signed.serialized)]);
    expect(methods).not.toContain("eth_estimateGas");
  });
});
