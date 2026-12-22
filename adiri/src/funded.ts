import { keccak256, stringToHex, type Address, type Hex } from "viem";
import { deal, deriveDeck } from "./reference/deck.js";
import { rank7 } from "./reference/rank7.js";

// Pure decisions the funded suite relies on. Each has a unit test that shows a deliberately wrong input failing.

export interface FeeReceipt {
  gasUsed: bigint;
  effectiveGasPrice: bigint;
}

/** gasUsed x effectiveGasPrice, in wei. */
export function feePaid(receipt: FeeReceipt): bigint {
  return receipt.gasUsed * receipt.effectiveGasPrice;
}

/** Throws unless the receipt paid a fee above zero: a free transaction means the fee accounting is not what we think. */
export function assertFeePositive(receipt: FeeReceipt): void {
  if (feePaid(receipt) <= 0n) {
    throw new Error(`fee paid is not above zero (gasUsed ${receipt.gasUsed}, effectiveGasPrice ${receipt.effectiveGasPrice})`);
  }
}

export interface TransferObservation extends FeeReceipt {
  senderBefore: bigint;
  senderAfter: bigint;
  recipientBefore: bigint;
  recipientAfter: bigint;
  value: bigint;
}

/** Exact accounting: the recipient gains exactly value, the sender loses exactly value + fee. Empty list means exact. */
export function transferProblems(o: TransferObservation): string[] {
  const problems: string[] = [];
  const gained = o.recipientAfter - o.recipientBefore;
  if (gained !== o.value) problems.push(`recipient gained ${gained} wei, expected ${o.value}`);
  const lost = o.senderBefore - o.senderAfter;
  const expected = o.value + feePaid(o);
  if (lost !== expected) problems.push(`sender lost ${lost} wei, expected value + fee = ${expected}`);
  return problems;
}

export interface OrderedTx {
  nonce: number;
  blockNumber: bigint;
  transactionIndex: number;
}

/** "Lands in game order": sorted by nonce, (blockNumber, transactionIndex) must rise strictly. Empty list means in order. */
export function burstOrderProblems(txs: readonly OrderedTx[]): string[] {
  const problems: string[] = [];
  const byNonce = [...txs].sort((a, b) => a.nonce - b.nonce);
  for (let i = 1; i < byNonce.length; i += 1) {
    const prev = byNonce[i - 1] as OrderedTx;
    const cur = byNonce[i] as OrderedTx;
    if (cur.nonce !== prev.nonce + 1) problems.push(`nonces ${prev.nonce} and ${cur.nonce} are not consecutive`);
    const later = cur.blockNumber > prev.blockNumber || (cur.blockNumber === prev.blockNumber && cur.transactionIndex > prev.transactionIndex);
    if (!later) {
      problems.push(
        `nonce ${cur.nonce} (block ${cur.blockNumber}, index ${cur.transactionIndex}) is not after nonce ${prev.nonce} (block ${prev.blockNumber}, index ${prev.transactionIndex})`,
      );
    }
  }
  return problems;
}

/** Every seq in the order the Acted events appeared on chain (block, then log index) must be 0, 1, 2, ... */
export function seqOrderProblems(seqsInChainOrder: readonly number[]): string[] {
  const problems: string[] = [];
  seqsInChainOrder.forEach((seq, i) => {
    if (seq !== i) problems.push(`position ${i} holds seq ${seq}`);
  });
  return problems;
}

// ---------------------------------------------------------------- settle-shaped hands

export const HAND_START_STACK = 1_000n;
export const HAND_BET = 10n;
export const HAND_RAKE_BPS = 500;
export const HAND_RAKE_CAP = 30n;
const ACTION_FOLD = 0;
const ACTION_BET = 1;

export interface PlannedAct {
  seq: number;
  seat: number;
  action: number;
  amount: bigint;
}

/** Round one: every seat bets HAND_BET. Round two: seat 0 folds when there are more than two seats. */
export function planActs(seats: number, bet: bigint = HAND_BET): PlannedAct[] {
  const acts: PlannedAct[] = [];
  for (let s = 0; s < seats; s += 1) acts.push({ seq: s, seat: s, action: ACTION_BET, amount: bet });
  if (seats > 2) acts.push({ seq: seats, seat: 0, action: ACTION_FOLD, amount: 0n });
  return acts;
}

export interface SettlementExpectation {
  mask: number;
  rake: bigint;
  stacks: bigint[];
  scores: number[];
}

export interface SettlementInput {
  serverSeed: Hex;
  playerSeeds: readonly Hex[];
  acts: readonly PlannedAct[];
  startStack: bigint;
  rakeBps: number;
  rakeCap: bigint;
}

/** What AdiriProbe.settle must produce, computed with the independent TypeScript reference (brute-force best of 21). */
export function expectedSettlement(input: SettlementInput): SettlementExpectation {
  const seats = input.playerSeeds.length;
  const { holes, board } = deal(deriveDeck(input.serverSeed, input.playerSeeds), seats);
  const scores = holes.map((hole) => rank7([...hole, ...board]));
  const folded = Array.from({ length: seats }, () => false);
  const committed = Array.from({ length: seats }, () => 0n);
  for (const act of input.acts) {
    if (act.action === ACTION_FOLD) folded[act.seat] = true;
    else committed[act.seat] = (committed[act.seat] as bigint) + act.amount;
  }
  const pot = committed.reduce((a, b) => a + b, 0n);
  let rake = (pot * BigInt(input.rakeBps)) / 10_000n;
  if (rake > input.rakeCap) rake = input.rakeCap;
  const live = scores.map((score, seat) => (folded[seat] ? -1 : score));
  const best = Math.max(...live);
  const winners = live.flatMap((score, seat) => (score === best ? [seat] : []));
  const net = pot - rake;
  const share = net / BigInt(winners.length);
  const odd = net - share * BigInt(winners.length);
  const stacks = committed.map((c) => input.startStack - c);
  winners.forEach((seat, i) => {
    stacks[seat] = (stacks[seat] as bigint) + share + (i === 0 ? odd : 0n);
  });
  const mask = winners.reduce((m, seat) => m | (1 << seat), 0);
  return { mask, rake, stacks, scores };
}

export interface SettlementObservation {
  mask: number;
  rake: bigint;
  stacks: readonly bigint[];
}

/** Differences between the chain and the reference; empty list means they agree and chips are conserved. */
export function settlementProblems(
  expected: SettlementExpectation,
  observed: SettlementObservation,
  startStack: bigint,
): string[] {
  const problems: string[] = [];
  if (observed.mask !== expected.mask) problems.push(`winner mask ${observed.mask}, reference ${expected.mask}`);
  if (observed.rake !== expected.rake) problems.push(`rake ${observed.rake}, reference ${expected.rake}`);
  if (observed.stacks.join(",") !== expected.stacks.join(",")) {
    problems.push(`stacks ${observed.stacks.join(",")}, reference ${expected.stacks.join(",")}`);
  }
  const total = observed.stacks.reduce((a, b) => a + b, 0n) + observed.rake;
  const want = startStack * BigInt(observed.stacks.length);
  if (total !== want) problems.push(`chips not conserved: stacks plus rake ${total}, started with ${want}`);
  return problems;
}

// ---------------------------------------------------------------- EIP-712 act

export const ACTION_TYPES = {
  Action: [
    { name: "table", type: "address" },
    { name: "handId", type: "uint64" },
    { name: "seq", type: "uint32" },
    { name: "action", type: "uint8" },
    { name: "amount", type: "uint128" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

export function actionDomain(chainId: number, verifyingContract: Address): {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: Address;
} {
  return { name: "AdiriProbe", version: "1", chainId, verifyingContract };
}

/** The gas cost in wei of `gas` at a given base fee. Labelled "derived" wherever it is recorded. */
export function derivedCostWei(gas: bigint, baseFeePerGas: bigint): bigint {
  return gas * baseFeePerGas;
}

// ---------------------------------------------------------------- deterministic hand seeds

/** Server and player seeds of a probe hand. The salt lets a test search for a hand with a wanted property. */
export function handSeeds(id: bigint, seats: number, salt = 0): { serverSeed: Hex; playerSeeds: Hex[] } {
  return {
    serverSeed: keccak256(stringToHex(`adiri probe server seed ${id} ${salt}`)),
    playerSeeds: Array.from({ length: seats }, (_, s) => keccak256(stringToHex(`adiri probe player seed ${id} ${salt} ${s}`))),
  };
}

/** True when seat 0, the seat that folds in planActs, holds a strictly better 7-card score than every other seat. */
export function foldedSeatHoldsBest(scores: readonly number[]): boolean {
  const [first, ...others] = scores;
  return first !== undefined && others.length > 0 && others.every((score) => first > score);
}

/** Smallest salt whose hand has the folded seat 0 holding the best cards, so the winner mask proves a fold wins nothing. */
export function findFoldedWinnerSalt(id: bigint, seats: number, maxTries = 5_000): number {
  for (let salt = 0; salt < maxTries; salt += 1) {
    const { serverSeed, playerSeeds } = handSeeds(id, seats, salt);
    const { scores } = expectedSettlement({
      serverSeed,
      playerSeeds,
      acts: planActs(seats),
      startStack: HAND_START_STACK,
      rakeBps: HAND_RAKE_BPS,
      rakeCap: HAND_RAKE_CAP,
    });
    if (foldedSeatHoldsBest(scores)) return salt;
  }
  throw new Error(`no salt below ${maxTries} gives the folded seat the best hand for ${seats} seats`);
}

// ---------------------------------------------------------------- fee ceiling and worst-case budget

/** No transaction of the suite may offer more than this per gas: Adiri's base fee is single-digit wei, so this is a safety ceiling. */
export const MAX_FEE_PER_GAS_WEI = 1_000_000_000n;
/** The tip is chosen by the suite, not by the node: a node that suggests 1 gwei would otherwise dominate a 7 wei base fee. */
export const MAX_TIP_WEI = 1_000n;
const BASE_FEE_HEADROOM = 2n;

export interface FeeFields {
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

/** maxFee = 2 x base fee + tip, tip = min(node suggestion, MAX_TIP_WEI). Throws when maxFee is above MAX_FEE_PER_GAS_WEI. */
export function capFees(baseFee: bigint | null, nodeTip: bigint, ceiling: bigint = MAX_FEE_PER_GAS_WEI): FeeFields {
  if (baseFee === null) throw new Error("the latest block has no base fee");
  const tip = nodeTip < MAX_TIP_WEI ? nodeTip : MAX_TIP_WEI;
  const maxFeePerGas = baseFee * BASE_FEE_HEADROOM + tip;
  if (maxFeePerGas > ceiling) {
    throw new Error(`fee ceiling: the offer ${maxFeePerGas} wei per gas is above the ceiling ${ceiling} wei per gas (base fee ${baseFee})`);
  }
  return { maxFeePerGas, maxPriorityFeePerGas: tip };
}

export interface GasBudgetLine {
  gas: bigint;
  count: number;
}

/** Most the run can spend: every gas limit times its count at the ceiling price, plus the TEL moved. */
export function worstCaseWei(lines: readonly GasBudgetLine[], maxFeePerGas: bigint, valueWei = 0n): bigint {
  return lines.reduce((sum, line) => sum + line.gas * BigInt(line.count) * maxFeePerGas, 0n) + valueWei;
}

/** Zero when the balance covers the need, else the missing wei. */
export function shortfallWei(balance: bigint, needed: bigint): bigint {
  return balance >= needed ? 0n : needed - balance;
}

// ---------------------------------------------------------------- EIP-170 deployment gas

const TX_BASE_GAS = 21_000n;
const CREATE_GAS = 32_000n;
const CALLDATA_NONZERO_BYTE_GAS = 16n;
const INITCODE_WORD_GAS = 2n;
const CODE_DEPOSIT_BYTE_GAS = 200n;
const MEMORY_WORD_GAS = 3n;
const MEMORY_QUADRATIC_DIVISOR = 512n;
const EXECUTION_GAS = 5n; // PUSH2 (3) + PUSH0 (2); RETURN itself costs only its memory expansion

/** Gas a deployment needs when its initcode RETURNs `runtimeBytes` of zeroed memory, counting every initcode byte as nonzero. */
export function deployGasRequired(initcodeBytes: number, runtimeBytes: number): bigint {
  const words = BigInt(Math.ceil(runtimeBytes / 32));
  const memory = MEMORY_WORD_GAS * words + (words * words) / MEMORY_QUADRATIC_DIVISOR;
  const initWords = BigInt(Math.ceil(initcodeBytes / 32));
  return (
    TX_BASE_GAS +
    CREATE_GAS +
    CALLDATA_NONZERO_BYTE_GAS * BigInt(initcodeBytes) +
    INITCODE_WORD_GAS * initWords +
    EXECUTION_GAS +
    memory +
    CODE_DEPOSIT_BYTE_GAS * BigInt(runtimeBytes)
  );
}

// ---------------------------------------------------------------- feature pin guard

export type PinDecision =
  | { action: "pin" }
  | { action: "compare" }
  | { action: "none" }
  | { action: "refuse"; message: string };

/** Decided in beforeAll, before any send, so a refusal never costs TEL. */
export function pinDecision(mode: "real" | "fork", pinFlag: boolean, pinFileExists: boolean): PinDecision {
  if (mode === "fork") {
    return pinFlag ? { action: "refuse", message: "Refusing to pin feature outcomes observed on a fork" } : { action: "none" };
  }
  if (pinFlag) {
    return pinFileExists
      ? { action: "refuse", message: "Refusing to overwrite the existing adiri/expected/features.funded.json: delete it by hand to re-pin" }
      : { action: "pin" };
  }
  return pinFileExists
    ? { action: "compare" }
    : { action: "refuse", message: "adiri/expected/features.funded.json does not exist: run npm run adiri:funded -- --pin to record the feature outcomes" };
}
