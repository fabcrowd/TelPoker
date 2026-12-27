import { handLedgerAbi } from "@telcoinpoker/shared";
import { encodeAbiParameters, encodeEventTopics, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import type { ChainContext } from "./chain";
import { handTxs } from "./explorer";

const LEDGER = "0x00000000000000000000000000000000000000a1";
const hash = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;

type Log = { topics: Hex[]; data: Hex; transactionHash: Hex; blockNumber: Hex; logIndex: Hex };
const log = (tx: number, block: number, index: number, topics: unknown, data: Hex): Log => ({ topics: topics as Hex[], data, transactionHash: hash(tx), blockNumber: `0x${block.toString(16)}`, logIndex: `0x${index.toString(16)}` });

const opened = log(1, 10, 0, encodeEventTopics({ abi: handLedgerAbi, eventName: "HandOpened", args: { table: 1, handId: 7n } }), encodeAbiParameters([{ type: "bytes32" }, { type: "uint8" }, { type: "uint8[]" }, { type: "address[]" }, { type: "address[]" }, { type: "uint128[]" }], [hash(8), 0, [], [], [], []]));
const blind = (tx: number, index: number, kind: number): Log =>
  log(tx, 11, index, encodeEventTopics({ abi: handLedgerAbi, eventName: "BlindPosted", args: { handId: 7n } }), encodeAbiParameters([{ type: "uint8" }, { type: "uint8" }, { type: "uint128" }], [0, kind, 5n]));
const acted = log(3, 12, 0, encodeEventTopics({ abi: handLedgerAbi, eventName: "Acted", args: { handId: 7n } }), encodeAbiParameters([{ type: "uint32" }, { type: "uint8" }, { type: "uint8" }, { type: "uint128" }, { type: "uint128" }, { type: "bool" }], [1, 2, 0, 0n, 0n, false]));
const settled = log(4, 13, 0, encodeEventTopics({ abi: handLedgerAbi, eventName: "HandSettled", args: { handId: 7n } }), encodeAbiParameters([{ type: "bytes32" }, { type: "uint128" }, { type: "uint128" }, { type: "uint128[]" }], [hash(9), 0n, 0n, []]));

describe("the transactions of a hand", () => {
  it("reads them from the hand's logs, one per transaction, in chain order, and marks the settlement", async () => {
    const asked: unknown[] = [];
    const chain = {
      config: { contracts: { handLedger: LEDGER } },
      reader: {
        request: async ({ method, params }: { method: string; params?: unknown[] }) => {
          if (method === "eth_blockNumber") return "0x64";
          const [filter] = params as [{ topics: unknown[] }];
          asked.push(filter);
          // HandOpened has the table before the hand's id, so it takes its own read.
          return filter.topics.length === 3 ? [opened] : [settled, acted, blind(2, 0, 0), blind(2, 1, 1)];
        },
      },
    } as unknown as ChainContext;

    expect(await handTxs(chain, 1, 7n)).toEqual([
      { hash: hash(1), label: "Hand opened", settles: false },
      { hash: hash(2), label: "Small blind, big blind", settles: false },
      { hash: hash(3), label: "Seat 3 folds", settles: false },
      { hash: hash(4), label: "Settled", settles: true },
    ]);
    expect(asked).toHaveLength(2);
    for (const filter of asked) expect(filter).toMatchObject({ address: LEDGER, fromBlock: "0x0", toBlock: "0x64" });
  });
});
