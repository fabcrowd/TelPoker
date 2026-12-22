import { describe, expect, it } from "vitest";
import type { TxRecord } from "../../src/results.js";
import { compareTx, type OnChainTx } from "../../src/verify.js";

const ME = "0x1111111111111111111111111111111111111111";
const TARGET = "0x2222222222222222222222222222222222222222";
const recorded: TxRecord = {
  hash: `0x${"ab".repeat(32)}`,
  from: ME,
  to: TARGET,
  contractAddress: null,
  nonce: 3,
  gasUsed: "21000",
  effectiveGasPrice: "7",
  blockNumber: "100",
  transactionIndex: 0,
  status: "success",
};
const onChain: OnChainTx = {
  chainId: 5,
  from: ME,
  to: TARGET,
  blockNumber: 100n,
  gasUsed: 21000n,
  effectiveGasPrice: 7n,
  status: "success",
  contractAddress: null,
};
const context = { presetChainId: 5, testAddress: ME };

describe("compareTx", () => {
  it("accepts a matching transaction, ignoring address case", () => {
    expect(compareTx(recorded, context, { ...onChain, to: TARGET.toUpperCase().replace("0X", "0x") })).toEqual([]);
  });

  it("fails on a wrong from", () => {
    expect(compareTx(recorded, context, { ...onChain, from: "0x3333333333333333333333333333333333333333" }).length).toBeGreaterThan(0);
    expect(compareTx({ ...recorded, from: TARGET }, context, onChain).length).toBeGreaterThan(0);
  });

  it("fails on a wrong to", () => {
    expect(compareTx(recorded, context, { ...onChain, to: ME }).join()).toMatch(/on-chain to/);
  });

  it("fails on wrong gas", () => {
    expect(compareTx(recorded, context, { ...onChain, gasUsed: 21001n }).join()).toMatch(/gasUsed/);
  });

  it("fails on a wrong status, block or chain", () => {
    expect(compareTx(recorded, context, { ...onChain, status: "reverted" }).join()).toMatch(/status/);
    expect(compareTx(recorded, context, { ...onChain, blockNumber: 101n }).join()).toMatch(/block/);
    expect(compareTx(recorded, context, { ...onChain, chainId: 6 }).join()).toMatch(/chain/);
  });

  it("checks the created contract for a deploy", () => {
    const deploy: TxRecord = { ...recorded, to: null, contractAddress: TARGET };
    expect(compareTx(deploy, context, { ...onChain, to: null, contractAddress: TARGET })).toEqual([]);
    expect(compareTx(deploy, context, { ...onChain, to: null, contractAddress: ME }).join()).toMatch(/contract/);
  });

  it("fails when the file has no test address", () => {
    expect(compareTx(recorded, { presetChainId: 5, testAddress: undefined }, onChain).join()).toMatch(/testAddress/);
  });
});
