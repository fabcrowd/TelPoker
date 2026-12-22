import type { PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import { txOf } from "../../src/table/auditFetch.js";
import type { ChainTx } from "../../src/table/auditTypes.js";
import { toRecord } from "../../src/table/browser/finish.js";
import { compareTx, type OnChainTx } from "../../src/verify.js";

// The first fresh deployment that reached the verify step on the real chain (2026-12-22) failed there: the three
// creations were recorded with `to: null` and no contract address, which the verify step refuses.

const DEPLOYER = "0x1111111111111111111111111111111111111111";
const CREATED = "0x2222222222222222222222222222222222222222";

const creation: ChainTx = {
  hash: `0x${"cd".repeat(32)}`,
  from: DEPLOYER,
  to: null,
  contractAddress: CREATED,
  nonce: 168,
  value: 0n,
  blockNumber: 557277n,
  timestamp: 1797955500n,
  transactionIndex: 0,
  status: "success",
  gasUsed: 187405n,
  gasLimit: 250000n,
  effectiveGasPrice: 7n,
  fn: "deploy",
};

const onChain: OnChainTx = {
  chainId: 2017,
  from: DEPLOYER,
  to: null,
  blockNumber: 557277n,
  gasUsed: 187405n,
  effectiveGasPrice: 7n,
  status: "success",
  contractAddress: CREATED,
};

const context = { presetChainId: 2017, testAddress: DEPLOYER };

describe("the record of a contract creation", () => {
  it("carries the created contract, so the verify step accepts it", () => {
    const record = toRecord(creation);
    expect(record.to).toBeNull();
    expect(record.contractAddress).toBe(CREATED);
    expect(compareTx(record, context, onChain)).toEqual([]);
  });

  it("still fails when the chain names another contract", () => {
    expect(compareTx(toRecord(creation), context, { ...onChain, contractAddress: DEPLOYER }).length).toBeGreaterThan(0);
  });

  it("is read from the chain with the contract its receipt names", async () => {
    const client = {
      getTransaction: async () => ({ from: DEPLOYER, to: null, input: "0x6080", nonce: 168, value: 0n, gas: 250000n }),
      getTransactionReceipt: async () => ({ blockNumber: 557277n, transactionIndex: 0, status: "success", gasUsed: 187405n, effectiveGasPrice: 7n, contractAddress: CREATED }),
      getBlock: async () => ({ timestamp: 1797955500n }),
    } as unknown as PublicClient;
    const tx = await txOf(client, creation.hash, []);
    expect(tx).toMatchObject({ fn: "deploy", to: null, contractAddress: CREATED });
    expect(compareTx(toRecord(tx), context, onChain)).toEqual([]);
  });

  it("adds no contract address to an ordinary call", () => {
    const { contractAddress: _dropped, ...call } = { ...creation, to: CREATED as `0x${string}` };
    expect("contractAddress" in toRecord(call)).toBe(false);
  });
});
