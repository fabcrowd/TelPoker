// The pages of an Adiri table (real chain or a fork of it) show and take amounts in that chain's display unit.
import { ADIRI_PRESET_ENV, displayUnitFor, exactUnitText, formatUnitAmount, parseUnitAmount } from "@telcoinpoker/shared";

const UNIT = displayUnitFor(Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID));

/** What to type into an amount field for exactly this many wei. */
export const typedAmount = (wei: bigint): string => exactUnitText(wei, UNIT);

/** A balance as the page writes it, without thousands separators. */
export const pageText = (wei: bigint): string => formatUnitAmount(wei, UNIT).replace(/,/g, "");

/** An amount the page wrote, in wei; null when the text is not one. */
export function weiOfPageText(text: string): bigint | null {
  const parsed = parseUnitAmount(text, UNIT);
  return parsed.ok ? parsed.wei : null;
}

/** The unit's word as it follows a number: "chip" or "chips". */
export const UNIT_WORD = `(?:${UNIT.namePlural}|${UNIT.name})`;
