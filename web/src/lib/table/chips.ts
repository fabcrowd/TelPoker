// Chips are a visual shorthand (UI-DESIGN 3.5): one stack of at most five chips, the amount beside it is the truth.
// The table's TEL stakes are small fractions, so denominations count in hundredths of a big blind (a 100 chip is one big blind).
export const CHIP_CLASS: Record<number, string> = { 1: "", 5: "v5", 25: "v25", 100: "v100", 500: "v500", 1000: "v1k", 5000: "v5k" };
const DENOMINATIONS = [5000, 1000, 500, 100, 25, 5, 1];
const MAX_CHIPS = 5;

export function chipsFor(amount: bigint, bigBlind: bigint): number[] {
  const chips: number[] = [];
  let rest = bigBlind > 0n ? (amount * 100n) / bigBlind : 0n;
  for (const denomination of DENOMINATIONS) {
    while (rest >= BigInt(denomination) && chips.length < MAX_CHIPS) {
      chips.push(denomination);
      rest -= BigInt(denomination);
    }
  }
  return chips.length > 0 ? chips : [1];
}
