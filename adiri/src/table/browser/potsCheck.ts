import type { HandResultView } from "@telcoinpoker/shared";

/** What the chain says about a settled hand: the HandSettled event and the seat numbers of the hand's snapshot, in position order. */
export interface ChainSettlement {
  seatNumbers: readonly number[];
  payouts: readonly bigint[];
  uncalled: bigint;
  /** The fee each dealt-in seat paid (HandFeeCharged.feePerSeat). The fee is debited separately and is not in any pot or payout. */
  handFee?: bigint;
}

/**
 * Pure: the receipt of a hand against its own pots and against the chain.
 * - Every seat's payout on the receipt equals the chain's payout for that seat (both include the uncalled part).
 * - When the receipt has `pots`: each pot's winners add up to the pot; and every seat's payout minus its sum over the pots
 *   is that seat's uncalled return, which is never negative, adds up to the hand's `uncalled` over all seats, and falls on at
 *   most one seat (only the top bettor can have an uncalled part).
 * A voided hand has no pots and is not checked here.
 */
export function potsProblems(label: string, result: HandResultView, chain: ChainSettlement | null): string[] {
  if (result.voided) return [];
  const out: string[] = [];
  const payoutOf = (seat: number): bigint => BigInt(result.seats.find((s) => s.seat === seat)?.payout ?? "0");
  if (chain !== null) {
    for (const s of result.seats) {
      const pos = chain.seatNumbers.indexOf(s.seat);
      const onChain = pos < 0 ? undefined : chain.payouts[pos];
      if (onChain === undefined) out.push(`${label}: seat ${s.seat} is on the receipt but not in the chain's settlement`);
      else if (onChain !== BigInt(s.payout)) out.push(`${label}: seat ${s.seat} payout ${s.payout} on the receipt, ${onChain} on the chain`);
    }
    if (BigInt(result.uncalled) !== chain.uncalled) out.push(`${label}: uncalled ${result.uncalled} on the receipt, ${chain.uncalled} on the chain`);
  }
  out.push(...feeProblems(label, result, chain?.handFee));
  if (result.pots === undefined) return out;
  const perSeat = new Map<number, bigint>();
  result.pots.forEach((pot, i) => {
    const sum = pot.winners.reduce((a, w) => a + BigInt(w.amount), 0n);
    if (sum !== BigInt(pot.amount)) out.push(`${label}: pot ${i + 1} is ${pot.amount} but its winners add up to ${sum}`);
    for (const w of pot.winners) perSeat.set(w.seat, (perSeat.get(w.seat) ?? 0n) + BigInt(w.amount));
  });
  let returned = 0n;
  let returnedTo = 0;
  for (const s of result.seats) {
    const residual = payoutOf(s.seat) - (perSeat.get(s.seat) ?? 0n);
    if (residual < 0n) out.push(`${label}: seat ${s.seat} wins ${perSeat.get(s.seat)} over the pots but its payout is only ${s.payout}`);
    else if (residual > 0n) {
      returned += residual;
      returnedTo += 1;
    }
  }
  for (const seat of perSeat.keys()) if (!result.seats.some((s) => s.seat === seat)) out.push(`${label}: a pot names seat ${seat}, which is not on the receipt`);
  if (returned !== BigInt(result.uncalled)) out.push(`${label}: payouts beyond the pots add up to ${returned}, the receipt's uncalled is ${result.uncalled}`);
  if (returnedTo > 1) out.push(`${label}: ${returnedTo} seats got chips back that are in no pot; only one seat can have an uncalled bet`);
  return out;
}

/** The receipt's fee fields, when it has them: each seat's fee equals the chain's per-seat fee and the total is the sum of the seats' fees. */
function feeProblems(label: string, result: HandResultView, chainFee: bigint | undefined): string[] {
  const out: string[] = [];
  let sum = 0n;
  let any = false;
  for (const s of result.seats) {
    if (s.handFee === undefined) continue;
    any = true;
    sum += BigInt(s.handFee);
    if (chainFee !== undefined && BigInt(s.handFee) !== 0n && BigInt(s.handFee) !== chainFee) out.push(`${label}: seat ${s.seat} fee ${s.handFee} on the receipt, ${chainFee} on the chain`);
  }
  if (any && result.handFeeTotal !== undefined && BigInt(result.handFeeTotal) !== sum) out.push(`${label}: fee total ${result.handFeeTotal} on the receipt, the seats' fees add up to ${sum}`);
  return out;
}
