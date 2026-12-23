import { parseWeiString, type TableRulesView, type TurnView } from "@telcoinpoker/shared";
import { amountLabel } from "./amounts";

/** There is no top-up at the table: a player leaves (the stack returns to the lobby balance) and buys in again. */
export const STACK_UNDER_FEE_TEXT = "Your stack cannot cover the hand fee. Leave the table, then buy in again to be dealt in.";

export const FEE_EXPLANATION = "Each hand you are dealt into costs this fee. It repays the gas the table pays to put your hand on chain. A voided hand refunds it.";

/** The fee in wei, or 0n when it is absent, 0 or not a number. */
export function handFeeOf(rules: Pick<TableRulesView, "handFee"> | null | undefined): bigint {
  if (!rules?.handFee || !/^\d+$/.test(rules.handFee)) return 0n;
  return BigInt(rules.handFee);
}

/** "Hand fee 0.00001 TEL per hand" with the exact amount (never rounded to 0), or null when there is no fee. */
export function feeText(rules: Pick<TableRulesView, "handFee"> | null | undefined): string | null {
  const fee = handFeeOf(rules);
  return fee > 0n ? `Hand fee ${amountLabel(fee)} per hand` : null;
}

/** A stack at or under the fee is not dealt in. */
export function cannotCoverFee(stack: string, rules: Pick<TableRulesView, "handFee"> | null | undefined): boolean {
  const fee = handFeeOf(rules);
  return fee > 0n && parseWeiString(stack) <= fee;
}

/** When the action clock ends, in wall-clock milliseconds: `deadlineMs`, else (a server that sends none) `deadlineAt`, which is chain time in seconds. */
export function turnDeadlineMs(turn: TurnView): number {
  return turn.deadlineMs === undefined && turn.deadlineAt !== undefined ? turn.deadlineAt * 1000 : turn.deadlineMs;
}
