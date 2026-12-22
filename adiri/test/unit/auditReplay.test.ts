import { createPublicClient, custom, decodeFunctionData, encodeErrorResult, encodeFunctionResult, numberToHex, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import { loadAllArtifacts } from "../../src/table/artifacts.js";
import { replayRevert } from "../../src/table/auditReplay.js";
import { auditFromChain, type AuditPlan } from "../../src/table/browser/finish.js";
import { RunLog } from "../../src/table/chain.js";
import type { Deployment } from "../../src/table/deploy.js";
import { finishRun, type RunContext } from "../../src/table/session.js";
import { FIXTURE } from "./tableFixture.js";

const artifacts = loadAllArtifacts();
const abi = [...artifacts.HandLedger.abi, ...artifacts.PlayerVault.abi] as Abi;
const CALL = { from: FIXTURE.relayer, to: FIXTURE.ledger, data: "0x12345678" as Hex, gas: 500_000n, blockNumber: 77n };

/** A real viem client whose node answers eth_call with `answer`; `asked` keeps the parameters of each call. */
function nodeAnswering(answer: () => unknown): { client: PublicClient; asked: unknown[] } {
  const asked: unknown[] = [];
  const request = async ({ method, params }: { method: string; params?: unknown }): Promise<unknown> => {
    if (method !== "eth_call") throw new Error(`unexpected ${method}`);
    asked.push(params);
    return answer();
  };
  return { client: createPublicClient({ transport: custom({ request }, { retryCount: 0 }) }) as PublicClient, asked };
}

const rpcError = (code: number, message: string, data?: Hex) => (): never => {
  throw Object.assign(new Error(message), { code, ...(data !== undefined ? { data } : {}) });
};

describe("why a transaction reverted, asked of the chain with eth_call at its block", () => {
  it.each(["TooEarly", "NotVoidable", "AlreadyLeaving", "InsufficientBalance", "NonceAlreadyUsed"])("names the custom error %s, of the ledger or the vault", async (errorName) => {
    const { client, asked } = nodeAnswering(rpcError(3, "execution reverted", encodeErrorResult({ abi, errorName })));
    expect(await replayRevert(client, abi, CALL)).toBe(errorName);
    expect(asked).toHaveLength(1);
    expect((asked[0] as unknown[])[1]).toBe(numberToHex(77));
    expect((asked[0] as [{ gas: Hex; from: Address }])[0]).toMatchObject({ gas: numberToHex(500_000), from: FIXTURE.relayer });
  });

  it("names running out of gas, a revert without a reason, and an error it does not know", async () => {
    expect(await replayRevert(nodeAnswering(rpcError(-32003, "out of gas: gas required exceeds: 21000")).client, abi, CALL)).toBe("out of gas");
    expect(await replayRevert(nodeAnswering(rpcError(3, "execution reverted")).client, abi, CALL)).toBe("reverted without a reason");
    expect(await replayRevert(nodeAnswering(rpcError(3, "execution reverted", "0xdeadbeef")).client, abi, CALL)).toBe("unknown error 0xdeadbeef");
  });

  it("says so when the replay does not revert", async () => {
    expect(await replayRevert(nodeAnswering(() => "0x").client, abi, CALL)).toBe("no revert");
  });

  it("answers nothing when the node cannot replay the block", async () => {
    expect(await replayRevert(nodeAnswering(rpcError(-32000, "missing trie node")).client, abi, CALL)).toBeUndefined();
    expect(await replayRevert(nodeAnswering(rpcError(-32601, "the method eth_call does not exist")).client, abi, CALL)).toBeUndefined();
    expect(await replayRevert(nodeAnswering(() => { throw new Error("socket hang up"); }).client, abi, CALL)).toBeUndefined();
  });
});

const HEAD = 100n;

/** An empty deployment with no seats on a fake node at block 100; `tags` keeps the block every balance was read at. */
function emptyChain(): { client: PublicClient; tags: unknown[]; deployment: Deployment } {
  const tags: unknown[] = [];
  const request = async ({ method, params }: { method: string; params?: unknown }): Promise<unknown> => {
    if (method === "eth_blockNumber") return numberToHex(HEAD);
    if (method === "eth_chainId") return "0x1";
    if (method === "eth_getTransactionCount") return "0x0";
    if (method === "eth_getLogs") return [];
    if (method === "eth_getBalance") {
      tags.push((params as unknown[])[1]);
      return "0x0";
    }
    if (method === "eth_call") {
      const { functionName } = decodeFunctionData({ abi, data: (params as [{ data: Hex }])[0].data });
      const { config } = FIXTURE;
      const result = functionName === "tableConfig" ? { ...config, minBuyIn: 1n, maxBuyIn: 2n, relayer: FIXTURE.relayer } : 0n;
      return encodeFunctionResult({ abi, functionName, result });
    }
    throw new Error(`unexpected ${method}`);
  };
  const deployment = {
    ledger: FIXTURE.ledger, vault: FIXTURE.vault, registry: FIXTURE.operator, treasury: FIXTURE.treasury, relayer: FIXTURE.relayer, operator: FIXTURE.operator,
    table: 1, deploymentBlock: HEAD, config: { ...FIXTURE.config, maxSeats: 0 },
  } as unknown as Deployment;
  return { client: createPublicClient({ transport: custom({ request }, { retryCount: 0 }) }) as PublicClient, tags, deployment };
}

describe("the closing balances are read at the block of the last snapshot", () => {
  it("in the browser and open-table runs: wallets and treasury at the audit's pinned head", async () => {
    const { client, tags, deployment } = emptyChain();
    const plan = {
      client, deployment, wallets: [{ address: FIXTURE.players[0] }], log: new RunLog(), stats: { handsSeen: new Set() }, snapshots: [],
      before: { wallets: [0n], treasury: 0n }, treasury: FIXTURE.treasury, startBlock: HEAD + 1n, voidedHands: [], openTable: true, print: () => undefined,
    } as unknown as AuditPlan;
    await auditFromChain(plan);
    expect(tags.length).toBeGreaterThanOrEqual(5);
    expect(new Set(tags)).toEqual(new Set([numberToHex(HEAD)]));
  });

  it("in the chain run: at the final snapshot's block", async () => {
    const { client, tags, deployment } = emptyChain();
    const ctx = { env: { client, deployment, players: [], snapshots: [] }, deployment, treasuryAddress: FIXTURE.treasury, before: { wallets: [], treasury: 0n } } as unknown as RunContext;
    await finishRun(ctx);
    expect(tags).toHaveLength(4);
    expect(new Set(tags)).toEqual(new Set([numberToHex(HEAD)]));
  });
});
