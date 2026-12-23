// Pure rules for the per-hand fee, as the page-facing checks need them. Amounts are wei (bigint).
import { UNIT_WORD, weiOfPageText } from "./display.js";

/** A seat's stack on the page equals the chain's seat stack (net of the fee while the hand is open; payouts minus the fee after settle). */
export function stackParityProblems(label: string, pageStack: bigint | null, chainStack: bigint): string[] {
  if (pageStack === null) return [`${label}: the page shows no readable stack, the chain has ${chainStack}`];
  return pageStack === chainStack ? [] : [`${label}: stack ${pageStack} on the page, ${chainStack} on the chain`];
}

/** Every seat a page shows a stack for against the chain's stack of that seat. A seat the chain does not list has no stack to compare. */
export function handStackProblems(label: string, seats: readonly { n: number; stack: bigint | null }[], chainStacks: ReadonlyMap<number, bigint>): string[] {
  return seats.flatMap((s) => {
    const onChain = chainStacks.get(s.n);
    return onChain === undefined ? [`${label} seat ${s.n}: the page shows a seat the chain has no stack for`] : stackParityProblems(`${label} seat ${s.n}`, s.stack, onChain);
  });
}

/** A seat whose stack is at or below the fee is not dealt in. */
export const isDealtIn = (stack: bigint, handFee: bigint): boolean => stack > handFee;

/** Null when a buy-in reaches the minimum and leaves a stack above the fee, else the reason it does not. */
export function buyInProblem(amount: bigint, minBuyIn: bigint, handFee: bigint): string | null {
  if (amount < minBuyIn) return `buy-in ${amount} is below the minimum ${minBuyIn}`;
  if (!isDealtIn(amount, handFee)) return `buy-in ${amount} is not above the hand fee ${handFee}`;
  return null;
}

function feeOfText(text: string): bigint | null {
  const match = new RegExp(`([0-9][0-9,]*(?:\\.[0-9]+)?)\\s*${UNIT_WORD}\\b`).exec(text);
  return match === null ? null : weiOfPageText(match[1] as string);
}

/**
 * The fee must be shown before a player sits: the sit dialog (`sit-hand-fee`) and the top bar (`hand-fee`) both name the
 * table's fee exactly. Nothing is required when the table has no fee.
 */
export function feeTextProblems(label: string, handFee: bigint, sitText: string | null, barText: string | null): string[] {
  if (handFee === 0n) return [];
  const out: string[] = [];
  for (const [id, text] of [["sit-hand-fee", sitText], ["hand-fee", barText]] as const) {
    if (text === null) out.push(`${label}: ${id} is missing, the fee must be shown before a player sits`);
    else if (feeOfText(text) !== handFee) out.push(`${label}: ${id} reads "${text.slice(0, 60)}", the table's fee is ${handFee} wei`);
  }
  return out;
}
