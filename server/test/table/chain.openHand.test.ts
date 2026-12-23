// The real adapter's openHand: a revert in the block is answered like a refused simulation, at most twice in a row per table.
import { handLedgerAbi } from "@telcoinpoker/shared";
import { BaseError, CallExecutionError, encodeAbiParameters, encodeErrorResult, encodeEventTopics, ExecutionRevertedError, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { createChainAdapter } from "../../src/table/chain";
import { CallRevertedError, HaltedError, type ChainAdapter } from "../../src/table/types";

const ADDRESS: Address = "0x00000000000000000000000000000000000000a1";
const SEED_HASH: Hex = `0x${"22".repeat(32)}`;

/** The receipt of an openHand that opened hand `handId` at `table`. */
function opened(table: number, handId: bigint): object {
  const event = handLedgerAbi.find((x) => x.type === "event" && x.name === "HandOpened") as unknown as {
    inputs: readonly { name: string; type: string; indexed?: boolean }[];
  };
  const args: Record<string, unknown> = { table, handId, seedHash: SEED_HASH, buttonSeat: 0, seats: [0, 1], owners: [ADDRESS, ADDRESS], keys: [ADDRESS, ADDRESS], stacks: [500n, 500n] };
  const plain = event.inputs.filter((i) => i.indexed !== true);
  const log = {
    address: ADDRESS,
    topics: encodeEventTopics({ abi: handLedgerAbi, eventName: "HandOpened", args: args as never }),
    data: encodeAbiParameters(plain, plain.map((i) => args[i.name])),
  };
  return { status: "success", blockNumber: 5n, transactionHash: "0xab", blockTimestamp: null, seenAtMs: 0, gasUsed: 1n, effectiveGasPrice: 1n, logs: [log] };
}

/** The error a simulation gets when the chain would revert the call. */
function refusal(): Error {
  const cause = Object.assign(new BaseError("rpc error"), { data: encodeErrorResult({ abi: handLedgerAbi, errorName: "NotEnoughPlayers" }) });
  return new CallExecutionError(new ExecutionRevertedError({ cause, message: "execution reverted" }), { to: ADDRESS } as never);
}

/** `answers` are used up one per openHand sent: an Error rejects, anything else is the receipt. */
function adapter(answers: (Error | object)[], simulate: () => Promise<unknown> = () => Promise.resolve({})): { chain: ChainAdapter; warnings: string[] } {
  const warnings: string[] = [];
  const relayer = {
    submit: () => {
      const answer = answers.shift() as Error | object;
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
  const chain = createChainAdapter({
    publicClient: { call: simulate } as never,
    relayer: relayer as never,
    relayerAddress: ADDRESS,
    handLedger: ADDRESS,
    playerVault: ADDRESS,
    chainId: 2017,
    warn: (message) => warnings.push(message),
  });
  return { chain, warnings };
}

const reverted = (): Error => new CallRevertedError("openHand");

describe("openHand", () => {
  it("opens no hand when the call passed its simulation and reverted in the block", async () => {
    await expect(adapter([reverted()]).chain.openHand(1, 5n, SEED_HASH)).resolves.toBeNull();
  });

  it("passes every other failure on", async () => {
    await expect(adapter([new HaltedError("openHand paid no fee")]).chain.openHand(1, 5n, SEED_HASH)).rejects.toBeInstanceOf(HaltedError);
  });

  it("gives up on the third revert in a row at a table, with a warning for each one it skipped", async () => {
    const { chain, warnings } = adapter([reverted(), reverted(), reverted()]);
    await expect(chain.openHand(1, 5n, SEED_HASH)).resolves.toBeNull();
    await expect(chain.openHand(1, 6n, SEED_HASH)).resolves.toBeNull();
    expect(warnings).toEqual([expect.stringMatching(/table 1\b.*1 in a row/), expect.stringMatching(/table 1\b.*2 in a row/)]);
    await expect(chain.openHand(1, 7n, SEED_HASH)).rejects.toThrow("openHand reverted 3 times in a row at table 1");
  });

  it("counts from zero again after a hand opened", async () => {
    const { chain, warnings } = adapter([reverted(), reverted(), opened(1, 7n), reverted(), reverted()]);
    await chain.openHand(1, 5n, SEED_HASH);
    await chain.openHand(1, 6n, SEED_HASH);
    await expect(chain.openHand(1, 7n, SEED_HASH)).resolves.toMatchObject({ handId: 7n });
    await expect(chain.openHand(1, 8n, SEED_HASH)).resolves.toBeNull();
    await expect(chain.openHand(1, 9n, SEED_HASH)).resolves.toBeNull();
    expect(warnings.at(-1)).toMatch(/table 1\b.*2 in a row/);
  });

  it("counts each table by itself", async () => {
    const { chain, warnings } = adapter([reverted(), reverted(), reverted(), reverted()]);
    await chain.openHand(1, 5n, SEED_HASH);
    await chain.openHand(1, 6n, SEED_HASH);
    await expect(chain.openHand(2, 7n, SEED_HASH)).resolves.toBeNull();
    expect(warnings.at(-1)).toMatch(/table 2\b.*1 in a row/);
    await expect(chain.openHand(1, 8n, SEED_HASH)).rejects.toThrow("3 times in a row at table 1");
  });

  it("neither counts nor forgets when the simulation refuses", async () => {
    let refuse = false;
    const { chain } = adapter([reverted(), reverted(), reverted()], () => (refuse ? Promise.reject(refusal()) : Promise.resolve({})));
    await chain.openHand(1, 5n, SEED_HASH);
    await chain.openHand(1, 6n, SEED_HASH);
    refuse = true;
    await expect(chain.openHand(1, 7n, SEED_HASH)).resolves.toBeNull();
    refuse = false;
    await expect(chain.openHand(1, 8n, SEED_HASH)).rejects.toThrow("3 times in a row");
  });
});
