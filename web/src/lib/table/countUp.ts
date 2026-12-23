import { displayUnit } from "../unit";
import { unitText } from "./amounts";

/** How many decimals unitText shows for this wei amount (at least 2 in TEL, none for whole chips). */
export function decimalsOf(wei: bigint): number {
  return unitText(wei).split(".")[1]?.length ?? 0;
}

/**
 * The wei value to show at progress `p` (0 to 1) of a count from `start` to `end`: eased (ease-out cubic, as the prototype),
 * and cut to the precision the two ends use, so every frame is written the way the final value is and stays between the ends.
 */
export function countFrame(start: bigint, end: bigint, p: number): bigint {
  if (p >= 1) return end;
  const places = Math.max(decimalsOf(start), decimalsOf(end));
  const decimals = displayUnit().weiPerUnit.toString().length - 1;
  const quantum = 10n ** BigInt(Math.max(0, decimals - places));
  const eased = 1 - (1 - Math.max(0, p)) ** 3;
  const value = start + ((end - start) * BigInt(Math.round(eased * 10000))) / 10000n;
  const cut = value - (value % quantum);
  // Rounding toward zero can never leave the range between two ends that are multiples of the quantum.
  return end >= start ? (cut < start ? start : cut > end ? end : cut) : cut > start ? start : cut < end ? end : cut;
}
