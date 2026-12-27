import { handLedgerAbi } from "@telcoinpoker/shared";
import { decodeEventLog, encodeEventTopics, numberToHex, type Hex } from "viem";
import type { ChainContext } from "./chain";

export function explorerTxUrl(explorerUrl: string | null, hash: Hex | null): string | null {
  if (explorerUrl === null || hash === null) return null;
  return `${explorerUrl.replace(/\/+$/, "")}/tx/${hash}`;
}

/** One transaction of a hand, as its logs tell it. */
export interface HandTx {
  hash: Hex;
  label: string;
  /** It ended the hand: the settlement, or the void. */
  settles: boolean;
}

/** As far behind the head as chain.ts reads a hand's logs. An older hand gives none, so it gets no link. */
const LOG_WINDOW_BLOCKS = 5000n;
/** The events that carry the hand's id as their first topic. HandOpened has the table before it. */
const AFTER_OPEN = ["HandStarted", "BlindPosted", "StreetDealt", "Acted", "HandSettled", "HandVoided"] as const;
const STREETS = ["Hole cards committed", "Flop", "Turn", "River"];
const ACTIONS = ["folds", "checks", "calls", "bets or raises"];

interface Log {
  topics: [Hex, ...Hex[]];
  data: Hex;
  transactionHash: Hex;
  blockNumber: Hex;
  logIndex: Hex;
}

function words(log: Log): string {
  const { eventName, args } = decodeEventLog({ abi: handLedgerAbi, data: log.data, topics: log.topics }) as unknown as { eventName: string; args: Record<string, number | boolean> };
  if (eventName === "HandOpened") return "Hand opened";
  if (eventName === "HandStarted") return "Seeds accepted";
  if (eventName === "BlindPosted") return args.kind === 0 ? "Small blind" : "Big blind";
  if (eventName === "StreetDealt") return STREETS[Number(args.street)] ?? "Cards dealt";
  if (eventName === "Acted") return `Seat ${Number(args.seat) + 1} ${args.timedOut === true ? "timed out" : (ACTIONS[Number(args.action)] ?? "acts")}`;
  return eventName === "HandSettled" ? "Settled" : "Voided";
}

/** The hand's transactions in chain order, read from the ledger's logs. */
export async function handTxs(ctx: ChainContext, table: number, handId: bigint): Promise<HandTx[]> {
  const head = BigInt((await ctx.reader.request({ method: "eth_blockNumber" })) as string);
  const fromBlock = numberToHex(head > LOG_WINDOW_BLOCKS ? head - LOG_WINDOW_BLOCKS : 0n);
  const id = numberToHex(handId, { size: 32 });
  const read = (topics: unknown[]) =>
    ctx.reader.request({ method: "eth_getLogs", params: [{ address: ctx.config.contracts.handLedger, topics, fromBlock, toBlock: numberToHex(head) }] }) as Promise<Log[]>;
  const signature = (eventName: (typeof AFTER_OPEN)[number] | "HandOpened") => encodeEventTopics({ abi: handLedgerAbi, eventName })[0];
  const logs = (await Promise.all([read([signature("HandOpened"), numberToHex(table, { size: 32 }), id]), read([AFTER_OPEN.map(signature), id])])).flat();
  logs.sort((a, b) => Number(BigInt(a.blockNumber) - BigInt(b.blockNumber)) || Number(BigInt(a.logIndex) - BigInt(b.logIndex)));
  const txs: HandTx[] = [];
  for (const log of logs) {
    const label = words(log);
    const settles = label === "Settled" || label === "Voided";
    const same = txs.find((t) => t.hash === log.transactionHash);
    if (same === undefined) txs.push({ hash: log.transactionHash, label, settles });
    else {
      same.label = `${same.label}, ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
      same.settles ||= settles;
    }
  }
  return txs;
}
