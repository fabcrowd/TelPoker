import type { Address } from "viem";
import { isSidePotHand } from "./auditCoverage.js";
import { replayHands } from "./auditHands.js";
import type { AuditInput, ChainLog } from "./auditTypes.js";

// Deliberate breakages of fetched chain data. Each one changes a clean AuditInput in one way; the audit must then report
// a problem that matches `expect`. Breakage (b), a wrong board card, and the wrong-seat call of (d) happen on chain
// (scripts/table-breakages.ts); this file holds the ones that change the fetched data.

export interface DataBreakage {
  id: string;
  title: string;
  mutate: (input: AuditInput) => AuditInput;
  expect: RegExp;
  /** The data it breaks: the clean run (default), or the run whose hand the chain voided for a wrong board card. */
  on?: "voided";
}

function replaceLog(input: AuditInput, index: number, log: ChainLog): AuditInput {
  return { ...input, logs: input.logs.map((l, i) => (i === index ? log : l)) };
}

function indexOfFirst(input: AuditInput, name: string): number {
  const i = input.logs.findIndex((l) => l.name === name);
  if (i < 0) throw new Error(`the data has no ${name} log to break`);
  return i;
}

function payoutPlusOneWei(input: AuditInput): AuditInput {
  const i = indexOfFirst(input, "HandSettled");
  const log = input.logs[i] as ChainLog;
  const payouts = [...(log.args.payouts as readonly bigint[])];
  payouts[0] = (payouts[0] as bigint) + 1n;
  return replaceLog(input, i, { ...log, args: { ...log.args, payouts } });
}

function zeroFee(input: AuditInput): AuditInput {
  const tx = input.txs.find((t) => t.fn === "openHand");
  if (tx === undefined) throw new Error("the data has no openHand transaction to break");
  return { ...input, txs: input.txs.map((t) => (t === tx ? { ...t, effectiveGasPrice: 0n } : t)) };
}

/** Two consecutive Acted logs of one hand trade places in the chain's order. */
function swapActed(input: AuditInput): AuditInput {
  const acted = input.logs.map((l, i) => ({ l, i })).filter((x) => x.l.name === "Acted");
  const pair = acted.find((x, k) => k > 0 && (acted[k - 1] as { l: ChainLog }).l.args.handId === x.l.args.handId);
  if (pair === undefined) throw new Error("the data has no two Acted logs in one hand to swap");
  const first = acted[acted.indexOf(pair) - 1] as { l: ChainLog; i: number };
  const swap = (a: ChainLog, b: ChainLog): ChainLog => ({ ...a, blockNumber: b.blockNumber, logIndex: b.logIndex, transactionIndex: b.transactionIndex });
  return {
    ...input,
    logs: input.logs.map((l, i) => (i === first.i ? swap(first.l, pair.l) : i === pair.i ? swap(pair.l, first.l) : l)),
  };
}

function removeHand(input: AuditInput, handId: bigint): AuditInput {
  const gone = new Set(input.logs.filter((l) => l.args.handId === handId).map((l) => l.txHash));
  return { ...input, logs: input.logs.filter((l) => l.args.handId !== handId), txs: input.txs.filter((t) => !gone.has(t.hash)) };
}

/** Every hand the coverage rule accepts as a side-pot hand is gone: a random hand can be a second one, and would hide the loss of the first. */
function removeSidePotHands(input: AuditInput): AuditInput {
  const logs = [...input.logs].sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
  const hands = replayHands({ ...input, logs }, []).filter(isSidePotHand);
  if (hands.length === 0) throw new Error("breakage e: the clean run has no hand with a qualifying side pot to remove");
  return hands.reduce((rest, h) => removeHand(rest, h.handId), input);
}

/** Two relayer transactions with adjacent nonces trade nonces, so the nonce order no longer matches the chain order. */
function swapRelayerNonces(input: AuditInput): AuditInput {
  const relayer = input.addresses.relayer.toLowerCase();
  const own = input.txs.filter((t) => (t.from as Address).toLowerCase() === relayer).sort((a, b) => a.nonce - b.nonce);
  const a = own[2];
  const b = own[3];
  if (a === undefined || b === undefined) throw new Error("the data has too few relayer transactions to swap");
  return { ...input, txs: input.txs.map((t) => (t === a ? { ...t, nonce: b.nonce } : t === b ? { ...t, nonce: a.nonce } : t)) };
}

/** The first hand's HandFeeCharged is gone: that hand's fee is not accounted. */
function removeFeeCharge(input: AuditInput): AuditInput {
  const i = indexOfFirst(input, "HandFeeCharged");
  return { ...input, logs: input.logs.filter((_, k) => k !== i) };
}

/** The first hand's fee is 1 wei more per seat than the table's. */
function wrongFeeAmount(input: AuditInput): AuditInput {
  const i = indexOfFirst(input, "HandFeeCharged");
  const log = input.logs[i] as ChainLog;
  return replaceLog(input, i, { ...log, args: { ...log.args, feePerSeat: (log.args.feePerSeat as bigint) + 1n } });
}

/** The voided hand's HandFeeRefunded is gone: the players never got the fee back. */
function removeFeeRefund(input: AuditInput): AuditInput {
  const i = indexOfFirst(input, "HandFeeRefunded");
  return { ...input, logs: input.logs.filter((_, k) => k !== i) };
}

/** The first fee claim is sent by, and paid to, the operator instead of the table's relayer. */
function claimByAnother(input: AuditInput): AuditInput {
  const i = indexOfFirst(input, "HandFeesClaimed");
  const log = input.logs[i] as ChainLog;
  const { operator } = input.addresses;
  const broken = replaceLog(input, i, { ...log, args: { ...log.args, relayer: operator } });
  return { ...broken, txs: input.txs.map((t) => (t.hash === log.txHash ? { ...t, from: operator } : t)) };
}

const PROGRESS_EVENTS = new Set(["HandOpened", "HandStarted", "BlindPosted", "StreetDealt", "Acted"]);

/** A timeout that waited out actTimeout is moved one second before its deadline (block and transaction). */
function earlyTimeout(input: AuditInput): AuditInput {
  const wait = BigInt(input.config.actTimeout);
  const sorted = [...input.logs].sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
  for (const [i, log] of sorted.entries()) {
    if (log.name !== "Acted" || log.args.timedOut !== true) continue;
    const before = sorted.slice(0, i).filter((l) => PROGRESS_EVENTS.has(l.name) && l.args.handId === log.args.handId);
    const last = before[before.length - 1];
    if (last === undefined || log.timestamp - last.timestamp < wait) continue;
    const early = last.timestamp + wait - 1n;
    return {
      ...input,
      logs: input.logs.map((l) => (l === log ? { ...l, timestamp: early } : l)),
      txs: input.txs.map((t) => (t.hash === log.txHash ? { ...t, timestamp: early } : t)),
    };
  }
  throw new Error("the data has no timeout that waited out actTimeout to break");
}

/** The transaction becomes a call of `fn`, in the runner's count too, so that nothing but the rule under test sees a difference. */
function recast(input: AuditInput, hash: ChainLog["txHash"], fn: string): AuditInput {
  const tx = input.txs.find((t) => t.hash === hash);
  if (tx === undefined) throw new Error(`the data has no transaction ${hash} to break`);
  const counts = input.expected.txCounts;
  const txCounts = { ...counts, [tx.fn]: (counts[tx.fn] ?? 0) - 1, [fn]: (counts[fn] ?? 0) + 1 };
  return { ...input, txs: input.txs.map((t) => (t === tx ? { ...t, fn } : t)), expected: { ...input.expected, txCounts } };
}

/**
 * The voided hand as a real open table shows it when the operator withholds `settle`: one dealt-in owner is an outside wallet,
 * and the hand, long started, is voided as stalled once settleTimeout has passed.
 */
function voidAfterStart(input: AuditInput): AuditInput {
  const i = indexOfFirst(input, "HandVoided");
  const log = input.logs[i] as ChainLog;
  const owners = (input.logs.find((l) => l.name === "HandOpened" && l.args.handId === log.args.handId)?.args.owners ?? []) as readonly Address[];
  const outside = input.addresses.players.findIndex((p) => p.toLowerCase() === owners[owners.length - 1]?.toLowerCase());
  if (outside < 0) throw new Error("the voided hand has no player to turn into an outside owner");
  const inside = <T>(values: readonly T[]): T[] => values.filter((_, k) => k !== outside);
  const only = <T>(values: readonly T[]): T[] => values.filter((_, k) => k === outside);
  const later = log.timestamp + BigInt(input.config.settleTimeout);
  const cast = recast(input, log.txHash, "voidHand");
  const { players } = input.addresses;
  const b = input.balances;
  return {
    ...cast,
    logs: input.logs.map((l) => (l.txHash !== log.txHash ? l : { ...l, timestamp: later, ...(l === log ? { args: { ...l.args, reason: 1 } } : {}) })),
    txs: cast.txs.map((t) => (t.hash === log.txHash ? { ...t, timestamp: later } : t)),
    addresses: { ...input.addresses, players: inside(players), outsiders: only(players) },
    balances: {
      ...b, walletBefore: inside(b.walletBefore), walletAfter: inside(b.walletAfter), lobbyAfter: inside(b.lobbyAfter), stackAfter: inside(b.stackAfter),
      outsiderLobbyAfter: only(b.lobbyAfter), outsiderStackAfter: only(b.stackAfter),
    },
    expected: { ...cast.expected, coverage: "settled-only", outsiderVoids: { ownAddresses: inside(players) } },
  };
}

/** The leave a player asked for in the middle of a hand becomes the relayer's own removeSeat; the timeout that follows at once stays. */
function removeSeatMidHand(input: AuditInput): AuditInput {
  const leave = input.logs.find((l) => l.name === "LeaveRequested" && l.args.immediate === false);
  if (leave === undefined) throw new Error("the data has no leave in the middle of a hand to break");
  return recast(input, leave.txHash, "removeSeat");
}

export const DATA_BREAKAGES: readonly DataBreakage[] = [
  { id: "a", title: "a HandSettled payout changed by 1 wei", mutate: payoutPlusOneWei, expect: /payouts \[.*\] differ from the engine's/ },
  { id: "c", title: "a receipt with a fee of zero", mutate: zeroFee, expect: /paid a fee of 0:/ },
  { id: "d", title: "two Acted logs swapped", mutate: swapActed, expect: /was to act|seq \d+, expected/ },
  { id: "e", title: "every side-pot hand removed", mutate: removeSidePotHands, expect: /coverage: .*pot layers/ },
  { id: "f", title: "two relayer transactions swapped in nonce order", mutate: swapRelayerNonces, expect: /is not after nonce/ },
  { id: "g", title: "a hand whose fee is not accounted (HandFeeCharged removed)", mutate: removeFeeCharge, expect: /no HandFeeCharged event/ },
  { id: "h", title: "a timeout recorded one second before its deadline", mutate: earlyTimeout, expect: /timeout .* before its deadline/ },
  { id: "i", title: "a hand fee of the wrong amount", mutate: wrongFeeAmount, expect: /HandFeeCharged feePerSeat \d+ differs from the table's handFee/ },
  { id: "j", title: "a void whose fee refund is missing", mutate: removeFeeRefund, expect: /the void did not give the fee back/, on: "voided" },
  { id: "k", title: "a fee claim by an address that is not the table's relayer", mutate: claimByAnother, expect: /HandFeesClaimed .* as the receiver, not the table's relayer/ },
  { id: "l", title: "a started hand voided as stalled on a real open table, with an outside owner dealt in", mutate: voidAfterStart, expect: /hand voided \(reason 1\)/, on: "voided" },
  { id: "m", title: "the relayer removes a dealt-in seat in the middle of a hand", mutate: removeSeatMidHand, expect: /removeSeat 0x\w+ .* while it was dealt in and not folded/ },
];
