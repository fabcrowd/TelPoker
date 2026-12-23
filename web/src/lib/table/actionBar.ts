import type { LegalView } from "@telcoinpoker/shared";
import { parseAmount, parseAmountMessage } from "../parseTel";
import { unitName } from "../unit";

export type ActionButton = "fold" | "check" | "call" | "raise";

/** Which buttons the legal-action set allows. Fold is always legal on the seat's turn. */
export function visibleActions(legal: LegalView): ActionButton[] {
  const out: ActionButton[] = [];
  if (legal.fold) out.push("fold");
  if (legal.check) out.push("check");
  if (legal.call !== null) out.push("call");
  if (legal.raiseMin !== null && legal.raiseMax !== null) out.push("raise");
  return out;
}

export type RaiseCheck = { ok: true; amount: bigint } | { ok: false; message: string };

/**
 * Raise-to must lie inside the legal bounds of the state; the contract would revert anything else. `isBet` picks the words of a refusal:
 * without it a seat that may check counts as betting, which is wrong only for the big blind's option before the flop.
 */
export function checkRaise(text: string, legal: LegalView, format: (wei: bigint) => string, isBet: boolean = legal.check): RaiseCheck {
  if (legal.raiseMin === null || legal.raiseMax === null) return { ok: false, message: "Raising is not allowed now." };
  const parsed = parseAmount(text);
  if (!parsed.ok) return { ok: false, message: parseAmountMessage(parsed.reason) };
  const min = BigInt(legal.raiseMin);
  const max = BigInt(legal.raiseMax);
  const word = isBet ? "bet is" : "raise is to";
  if (parsed.wei < min) return { ok: false, message: `The smallest ${word} ${format(min)} ${unitName()}.` };
  if (parsed.wei > max) return { ok: false, message: `The largest ${word} ${format(max)} ${unitName()}.` };
  return { ok: true, amount: parsed.wei };
}
