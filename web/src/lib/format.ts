import { formatTel, formatUnitAmount, parseWeiString, TEL_DECIMALS } from "@telcoinpoker/shared";
import { displayUnit, showsChips, unitName } from "./unit";

export const EMPTY_VALUE = "–";
const MINUS = "−"; // U+2212

/**
 * Signed TEL amount: "+1.50 TEL", "−1.50 TEL", "0.00 TEL". The sign keeps the result readable without colour.
 * Below 1 TEL it keeps up to six decimals like the leaderboard, so a real win at small stakes never reads "0.00 TEL".
 */
export function formatNet(netWei: string): string {
  return `${formatWinnings(netWei)} ${unitName()}`;
}

const ONE_TEL = 10n ** BigInt(TEL_DECIMALS);
const SMALL_AMOUNT_DIGITS = 6;

/** Signed TEL amount without the unit, for a column that names it. Below 1 TEL it keeps up to six decimals, because table stakes can be thousandths of a TEL. */
export function formatWinnings(netWei: string): string {
  const wei = parseWeiString(netWei);
  const chips = showsChips();
  if (wei === 0n) return chips ? "0" : formatTel(wei);
  const abs = wei < 0n ? -wei : wei;
  const tel = (): string => (abs >= ONE_TEL ? formatTel(abs) : formatTel(abs, SMALL_AMOUNT_DIGITS).replace(/0{1,4}$/, ""));
  const text = chips ? formatUnitAmount(abs, displayUnit()) : tel();
  return `${wei < 0n ? MINUS : "+"}${text}`;
}

export function netSign(netWei: string): "positive" | "negative" | "zero" {
  const wei = parseWeiString(netWei);
  return wei > 0n ? "positive" : wei < 0n ? "negative" : "zero";
}

/** Ratio 0..1 as a percentage with one decimal. */
export function formatPercent(ratio: number | null): string {
  if (ratio === null) return EMPTY_VALUE;
  return `${(Math.round(ratio * 1000) / 10).toFixed(1)}%`;
}

export function formatDecimal(value: number | null, digits = 2): string {
  if (value === null) return EMPTY_VALUE;
  return value.toFixed(digits);
}

/** formatDecimal with the same minus sign (U+2212) as the TEL amounts beside it. */
export function formatSignedDecimal(value: number | null): string {
  return formatDecimal(value).replace(/^-/, MINUS);
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return EMPTY_VALUE;
  return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}
