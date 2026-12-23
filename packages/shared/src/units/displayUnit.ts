// The unit a site shows amounts in. On chain everything stays wei; only the text a person reads or types is in the unit.
import { formatTel, TEL_DECIMALS } from "./formatTel.js";

export interface DisplayUnit {
  name: string;
  namePlural: string;
  /** A power of ten, so that every wei has a finite decimal text in the unit. */
  weiPerUnit: bigint;
}

export type ParseUnitResult =
  | { ok: true; wei: bigint }
  | { ok: false; reason: "empty" | "negative" | "invalid" | "too-many-decimals" };

const ONE_TEL = 10n ** BigInt(TEL_DECIMALS);
const SHOWN_DECIMALS = 2;
/** Digits with or without thousands separators, which must then sit every three digits. */
const AMOUNT = /^(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d*))?$/;

const decimalsOf = (unit: DisplayUnit): number => unit.weiPerUnit.toString().length - 1;
const grouped = (digits: bigint): string => digits.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const fractionOf = (abs: bigint, unit: DisplayUnit): string => (abs % unit.weiPerUnit).toString().padStart(decimalsOf(unit), "0");

/**
 * An amount for reading. TEL reads as formatTel writes it. Any other unit shows whole units, plus up to two decimals when
 * there is a remainder, cut toward zero: a player is never shown more than there is.
 * `exact` keeps every decimal the amount needs, for a limit or a figure that will be checked (TEL keeps at least two).
 */
export function formatUnitAmount(wei: bigint, unit: DisplayUnit, { exact = false }: { exact?: boolean } = {}): string {
  if (unit.weiPerUnit === ONE_TEL) return exact ? formatTel(wei, TEL_DECIMALS).replace(/(\.\d{2}\d*?)0+$/, "$1") : formatTel(wei);
  const abs = wei < 0n ? -wei : wei;
  const whole = abs / unit.weiPerUnit;
  const fraction = fractionOf(abs, unit).slice(0, exact ? undefined : SHOWN_DECIMALS).replace(/0+$/, "");
  const text = fraction === "" ? grouped(whole) : `${grouped(whole)}.${fraction}`;
  return wei < 0n && text !== "0" ? `-${text}` : text;
}

/** Every wei of a non-negative amount, without separators: what an input field holds. parseUnitAmount reads it back. */
export function exactUnitText(wei: bigint, unit: DisplayUnit): string {
  const fraction = fractionOf(wei, unit).replace(/0+$/, "");
  const whole = (wei / unit.weiPerUnit).toString();
  return fraction === "" ? whole : `${whole}.${fraction}`;
}

/** Typed text to wei with no floats. Never rounds: digits finer than one wei are refused unless they are zeros. */
export function parseUnitAmount(text: string, unit: DisplayUnit): ParseUnitResult {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, reason: "empty" };
  if (trimmed.startsWith("-")) return { ok: false, reason: "negative" };
  const match = AMOUNT.exec(trimmed);
  const whole = (match?.[1] ?? "").replaceAll(",", "");
  const fraction = match?.[2] ?? "";
  if (match === null || (whole === "" && fraction === "")) return { ok: false, reason: "invalid" };
  const decimals = decimalsOf(unit);
  if (/[1-9]/.test(fraction.slice(decimals))) return { ok: false, reason: "too-many-decimals" };
  const part = BigInt(fraction.slice(0, decimals).padEnd(decimals, "0") || "0");
  return { ok: true, wei: BigInt(whole || "0") * unit.weiPerUnit + part };
}
