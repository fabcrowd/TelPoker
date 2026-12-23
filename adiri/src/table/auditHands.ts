import {
  applyAction,
  applyDeal,
  applyTimeout,
  deal,
  deriveDeck,
  holeCommitment,
  legalActions,
  openHand,
  postBlind,
  rank7,
  settle,
  type ActionValue,
  type HandConfig,
  type HandState,
} from "@telcoinpoker/shared";
import { decodeAbiParameters, hexToBytes, keccak256, type Hex } from "viem";
import type { AuditInput, ChainLog } from "./auditTypes.js";
import { describePots, type PotInfo } from "./potInfo.js";

export interface HandRecord {
  handId: bigint;
  outcome: "settled" | "voided" | "open";
  seatNumbers: number[];
  /** Stack of each dealt-in position as HandOpened listed it, before the hand fee. */
  startStacks: bigint[];
  boardCount: number;
  folded: boolean[];
  committed: bigint[];
  payouts: bigint[];
  rake: bigint;
  /** Stack of each position after the hand paid out (or refunded). */
  finalStacks: bigint[];
  pots: PotInfo | null;
  timeoutFolded: boolean;
  endedAt: { block: bigint; logIndex: number } | null;
  txHashes: Hex[];
}

interface Replay {
  state: HandState;
  opened: ChainLog;
  seeds: Hex[];
  commitments: Hex[];
  board: number[];
  timeoutFolded: boolean;
  scores: number[];
}

const HAND_EVENTS = new Set(["HandOpened", "HandStarted", "BlindPosted", "StreetDealt", "Acted", "HandSettled", "HandVoided", "HandFeeCharged", "HandFeeRefunded"]);

const sameList = (a: readonly bigint[], b: readonly bigint[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

const before = (a: ChainLog, b: ChainLog): boolean => (a.blockNumber === b.blockNumber ? a.logIndex < b.logIndex : a.blockNumber < b.blockNumber);

const BLIND_CHECK_EVENTS = new Set(["HandOpened", "HandSettled", "HandVoided", "BlindsChanged"]);
/** The contract's MIN_BIG_BLINDS. */
const MIN_BIG_BLINDS = 20n;

/** The blinds in force when the hand opened. `input.config` holds those of the last block, which a later vote may have changed. */
function blindsAt(input: AuditInput, opened: ChainLog): { smallBlind: bigint; bigBlind: bigint } {
  const changes = input.logs.filter((l) => l.name === "BlindsChanged" && Number(l.args.table) === input.table).sort((a, b) => (before(a, b) ? -1 : 1));
  const last = changes.filter((l) => before(l, opened)).at(-1);
  if (last !== undefined) return { smallBlind: last.args.smallBlind as bigint, bigBlind: last.args.bigBlind as bigint };
  // Before the first change: its level says how often the blinds of creation were doubled.
  const level = BigInt((changes[0]?.args.level as number | undefined) ?? 0);
  const { smallBlind, bigBlind } = (changes[0]?.args as { smallBlind: bigint; bigBlind: bigint } | undefined) ?? input.config;
  return { smallBlind: smallBlind >> level, bigBlind: bigBlind >> level };
}

/** Every change of the blinds: a doubling of the blinds of creation within the contract's bounds, between two hands, and the last one is what the table has now. */
function checkBlindChanges(input: AuditInput, problems: string[]): void {
  const ofTable = input.logs.filter((l) => BLIND_CHECK_EVENTS.has(l.name)).sort((a, b) => (before(a, b) ? -1 : 1));
  const changes = ofTable.filter((l) => l.name === "BlindsChanged" && Number(l.args.table) === input.table);
  const { config } = input;
  const finalLevel = BigInt((changes.at(-1)?.args.level as number | undefined) ?? 0);
  let level = 0;
  let open = false;
  for (const log of ofTable) {
    if (log.name !== "BlindsChanged") {
      open = log.name === "HandOpened";
      continue;
    }
    if (!changes.includes(log)) continue;
    const next = Number(log.args.level);
    const label = `blinds changed to level ${next} in block ${log.blockNumber}`;
    const at = (blind: bigint): bigint => (blind >> finalLevel) << BigInt(next);
    if (log.args.smallBlind !== at(config.smallBlind) || log.args.bigBlind !== at(config.bigBlind)) problems.push(`${label}: ${String(log.args.smallBlind)}/${String(log.args.bigBlind)} is not the blinds of creation doubled ${next} times`);
    if (open) problems.push(`${label}: a hand was open`);
    if (next > level && (log.args.bigBlind as bigint) * MIN_BIG_BLINDS > config.maxBuyIn) problems.push(`${label}: the largest buy-in is under ${MIN_BIG_BLINDS} big blinds`);
    level = next;
  }
}

function handConfig(input: AuditInput, opened: ChainLog): HandConfig {
  const { rakeBps, rakeCap, handFee } = input.config;
  return { ...blindsAt(input, opened), rakeBps, rakeCap, handFee };
}

/** The revealed seed against the committed hash, the posted board and the hole commitments; then the engine's payouts. */
function checkSettled(r: Replay, log: ChainLog, label: string, problems: string[]): void {
  const serverSeed = log.args.serverSeed as Hex;
  if (keccak256(serverSeed) !== (r.opened.args.seedHash as Hex)) problems.push(`${label}: the revealed seed does not hash to the committed seedHash`);
  const n = r.state.seatNumbers.length;
  const dealt = deal(deriveDeck(serverSeed, r.seeds), n);
  r.board.forEach((card, k) => {
    if (card !== dealt.board[k]) problems.push(`${label}: board card ${k} posted on chain is ${card}, the deck's is ${String(dealt.board[k])}`);
  });
  dealt.holes.forEach((hole, i) => {
    const expected = holeCommitment(serverSeed, r.opened.args.handId as bigint, r.state.seatNumbers[i] as number, hole[0], hole[1]);
    if (r.commitments[i] !== expected) problems.push(`${label}: hole commitment of position ${i} differs from the deck's`);
  });
  r.scores = r.state.folded.map((folded, i) => (folded ? 0 : rank7([...(dealt.holes[i] as [number, number]), ...dealt.board])));
  const result = settle(r.state, r.scores);
  const payouts = log.args.payouts as readonly bigint[];
  if (!sameList(result.payouts, payouts)) problems.push(`${label}: HandSettled payouts [${payouts.join(",")}] differ from the engine's [${result.payouts.join(",")}]`);
  if (result.rake !== log.args.rake) problems.push(`${label}: rake on chain ${String(log.args.rake)}, engine ${result.rake}`);
  if (result.uncalled !== log.args.uncalled) problems.push(`${label}: uncalled on chain ${String(log.args.uncalled)}, engine ${result.uncalled}`);
  const paid = payouts.reduce((a, b) => a + b, 0n) + (log.args.rake as bigint);
  const committed = r.state.committed.reduce((a, b) => a + b, 0n);
  if (paid !== committed) problems.push(`${label}: chips not conserved: payouts plus rake ${paid}, committed ${committed}`);
}

function applyLog(r: Replay, log: ChainLog, step: string, problems: string[]): void {
  const a = log.args;
  switch (log.name) {
    case "HandStarted": {
      r.seeds = [...(a.playerSeeds as readonly Hex[])];
      if (r.seeds.length !== r.state.seatNumbers.length) problems.push(`${step}: ${r.seeds.length} seeds for ${r.state.seatNumbers.length} seats`);
      return;
    }
    case "BlindPosted": {
      const { state, posted } = postBlind(r.state);
      r.state = state;
      const seat = state.seatNumbers[posted.pos] as number;
      if (seat !== a.seat || posted.amount !== a.amount || (posted.kind === "small" ? 0 : 1) !== a.kind) {
        problems.push(`${step}: seat ${String(a.seat)} amount ${String(a.amount)} kind ${String(a.kind)}, engine expects seat ${seat} amount ${posted.amount} ${posted.kind}`);
      }
      return;
    }
    case "StreetDealt": {
      const street = a.street as number;
      if (street === 0) r.commitments = [...decodeAbiParameters([{ type: "bytes32[]" }], a.data as Hex)[0]];
      else r.board.push(...hexToBytes(a.data as Hex));
      r.state = applyDeal(r.state, street);
      if (r.state.boardCount !== r.board.length) problems.push(`${step}: ${r.board.length} board cards posted, engine expects ${r.state.boardCount}`);
      return;
    }
    case "Acted": {
      const pos = r.state.toAct;
      if (pos === null) throw new Error("nobody is to act");
      if (a.seq !== r.state.nextSeq) problems.push(`${step}: seq ${String(a.seq)}, expected ${r.state.nextSeq}`);
      if (a.seat !== r.state.seatNumbers[pos]) problems.push(`${step}: seat ${String(a.seat)} acted, seat ${String(r.state.seatNumbers[pos])} was to act`);
      const before = r.state.stacks[pos] as bigint;
      if (a.timedOut === true) {
        const wanted = legalActions(r.state)?.check === true ? 1 : 0;
        if (a.action !== wanted || a.amount !== 0n) problems.push(`${step}: a timeout must ${wanted === 1 ? "check" : "fold"}, the chain shows action ${String(a.action)}`);
        r.timeoutFolded ||= wanted === 0;
        r.state = applyTimeout(r.state);
      } else {
        r.state = applyAction(r.state, { pos, action: a.action as ActionValue, amount: a.amount as bigint });
      }
      const moved = before - (r.state.stacks[pos] as bigint);
      if (moved !== a.moved) problems.push(`${step}: moved ${String(a.moved)}, engine ${moved}`);
      return;
    }
    case "HandSettled":
      checkSettled(r, log, step, problems);
      return;
    case "HandVoided": {
      const refunds = a.refunds as readonly bigint[];
      if (!sameList(refunds, r.state.committed)) problems.push(`${step}: refunds [${refunds.join(",")}] differ from what was committed [${r.state.committed.join(",")}]`);
      return;
    }
    default:
      return;
  }
}

function replayOne(input: AuditInput, logs: readonly ChainLog[], prevButton: number | null, problems: string[]): { record: HandRecord; button: number } {
  const opened = logs[0] as ChainLog;
  const handId = opened.args.handId as bigint;
  const seats = (opened.args.seats as readonly number[]).map((seat, i) => ({ seat, stack: (opened.args.stacks as readonly bigint[])[i] as bigint }));
  const button = opened.args.buttonSeat as number;
  const record: HandRecord = {
    handId, outcome: "open", seatNumbers: seats.map((s) => s.seat), startStacks: seats.map((s) => s.stack), boardCount: 0, folded: [], committed: [], payouts: [], rake: 0n,
    finalStacks: [], pots: null, timeoutFolded: false, endedAt: null, txHashes: [...new Set(logs.map((l) => l.txHash))],
  };
  const r: Replay = { state: openHand(handConfig(input, opened), seats, prevButton), opened, seeds: [], commitments: [], board: [], timeoutFolded: false, scores: [] };
  const fee = input.config.handFee;
  for (const s of seats) {
    if (s.stack <= fee) problems.push(`hand ${handId}: seat ${s.seat} was dealt in with a stack of ${s.stack}, not above the hand fee ${fee}`);
  }
  if (r.state.seatNumbers[r.state.buttonPos] !== button) problems.push(`hand ${handId}: button seat on chain ${button}, engine ${String(r.state.seatNumbers[r.state.buttonPos])}`);
  const settled = (): HandRecord => ({ ...record, boardCount: r.board.length, folded: [...r.state.folded], committed: [...r.state.committed], timeoutFolded: r.timeoutFolded });
  for (const log of logs.slice(1)) {
    const step = `hand ${handId}, ${log.name} at block ${log.blockNumber} log ${log.logIndex}`;
    try {
      applyLog(r, log, step, problems);
    } catch (error) {
      problems.push(`${step}: the engine rejects it (${error instanceof Error ? error.message : "error"})`);
      return { record: settled(), button };
    }
    if (log.name === "HandSettled" || log.name === "HandVoided") {
      record.endedAt = { block: log.blockNumber, logIndex: log.logIndex };
      record.outcome = log.name === "HandSettled" ? "settled" : "voided";
      record.payouts = log.name === "HandSettled" ? [...(log.args.payouts as readonly bigint[])] : [...(log.args.refunds as readonly bigint[])];
      record.rake = log.name === "HandSettled" ? (log.args.rake as bigint) : 0n;
      // The replayed stacks are after the hand fee; a void gives the fee back with the committed chips.
      record.finalStacks = r.state.stacks.map((s, i) => s + (record.payouts[i] as bigint) + (log.name === "HandVoided" ? fee : 0n));
      if (log.name === "HandVoided") problems.push(`hand ${handId}: hand voided (reason ${String(log.args.reason)})`);
      else record.pots = describePots(r.state.committed, r.state.folded, r.scores, record.payouts, record.rake);
    }
  }
  if (record.outcome === "open") problems.push(`hand ${handId}: no HandSettled or HandVoided event`);
  return { record: settled(), button };
}

/** Rebuilds every hand from its events, in log order, through the shared engine and the deck and ranking reference. */
export function replayHands(input: AuditInput, problems: string[]): HandRecord[] {
  checkBlindChanges(input, problems);
  const byHand = new Map<bigint, ChainLog[]>();
  for (const log of input.logs) {
    if (!HAND_EVENTS.has(log.name)) continue;
    const id = log.args.handId as bigint;
    byHand.set(id, [...(byHand.get(id) ?? []), log]);
  }
  const records: HandRecord[] = [];
  let prevButton: number | null = null;
  for (const [handId, logs] of byHand) {
    if ((logs[0] as ChainLog).name !== "HandOpened") {
      problems.push(`hand ${handId}: first event is ${(logs[0] as ChainLog).name}, not HandOpened`);
      continue;
    }
    const { record, button } = replayOne(input, logs, prevButton, problems);
    prevButton = button;
    records.push(record);
  }
  return records;
}
