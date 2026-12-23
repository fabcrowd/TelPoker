import { parseUnitAmount, TEL_DECIMALS } from "@telcoinpoker/shared";
import { displayUnit, showsChips } from "./unit";

export type ParseTelResult =
  | { ok: true; wei: bigint }
  | { ok: false; reason: "empty" | "negative" | "invalid" | "too-many-decimals" };

const ONE_TEL = 10n ** BigInt(TEL_DECIMALS);
const DECIMAL = /^(\d*)(?:\.(\d*))?$/;

/**
 * Decimal TEL text to wei, with no floats. Never rounds: more than 18 fractional digits (zeros beyond the
 * 18th excepted) are refused, so a typed amount is exactly the amount sent.
 */
export function parseTel(text: string): ParseTelResult {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, reason: "empty" };
  if (trimmed.startsWith("-")) return { ok: false, reason: "negative" };
  const match = DECIMAL.exec(trimmed);
  if (!match) return { ok: false, reason: "invalid" };
  const whole = match[1] ?? "";
  const fraction = match[2] ?? "";
  if (whole === "" && fraction === "") return { ok: false, reason: "invalid" };
  const extra = fraction.slice(TEL_DECIMALS);
  if (/[1-9]/.test(extra)) return { ok: false, reason: "too-many-decimals" };
  const padded = fraction.slice(0, TEL_DECIMALS).padEnd(TEL_DECIMALS, "0");
  return { ok: true, wei: BigInt(whole === "" ? "0" : whole) * ONE_TEL + BigInt(padded) };
}

const MESSAGES = {
  empty: "Enter an amount.",
  negative: "The amount cannot be negative.",
  invalid: "Use digits and one decimal point, for example 12.5.",
  "too-many-decimals": "TEL has at most 18 decimal places.",
} as const;

export function parseTelMessage(reason: keyof typeof MESSAGES): string {
  return MESSAGES[reason];
}

/** A typed amount in the display unit, to wei. TEL input behaves as `parseTel`; chips also take thousands separators. */
export function parseAmount(text: string): ParseTelResult {
  return showsChips() ? parseUnitAmount(text, displayUnit()) : parseTel(text);
}

export function parseAmountMessage(reason: keyof typeof MESSAGES): string {
  if (!showsChips() || reason !== "too-many-decimals") return MESSAGES[reason];
  const { name, weiPerUnit } = displayUnit();
  return `A ${name} has at most ${weiPerUnit.toString().length - 1} decimal places.`;
}
