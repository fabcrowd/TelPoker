// Raise sizing (UI-DESIGN 5.4): presets, the slider and the pot share. Every amount is a raise-to, in wei.
export type PresetKind = "x2.2" | "x2.5" | "x3" | "x4" | "p25" | "p33" | "p50" | "p75" | "pot" | "allin";

export interface SizingContext {
  /** The seat's total chips on this street so far. */
  myStreetBet: bigint;
  betToMatch: bigint;
  pot: bigint;
  min: bigint;
  max: bigint;
}

const PREFLOP: PresetKind[] = ["x2.2", "x2.5", "x3", "x4", "pot", "allin"];
const POSTFLOP: PresetKind[] = ["p25", "p33", "p50", "p75", "pot", "allin"];
const LABELS: Record<PresetKind, string> = { "x2.2": "2.2x", "x2.5": "2.5x", x3: "3x", x4: "4x", p25: "25%", p33: "33%", p50: "50%", p75: "75%", pot: "Pot", allin: "All-in" };

// An upright phone has four of them, in one row.
const UPRIGHT_PREFLOP: PresetKind[] = ["x2.5", "x3", "pot", "allin"];
const UPRIGHT_POSTFLOP: PresetKind[] = ["p25", "p50", "pot", "allin"];

export const presetsFor = (street: number, upright = false): PresetKind[] => (street === 0 ? (upright ? UPRIGHT_PREFLOP : PREFLOP) : upright ? UPRIGHT_POSTFLOP : POSTFLOP);
export const presetLabel = (kind: PresetKind): string => LABELS[kind];

const clamp = (v: bigint, min: bigint, max: bigint): bigint => (v < min ? min : v > max ? max : v);
const MULTIPLES: Partial<Record<PresetKind, [bigint, bigint]>> = { "x2.2": [22n, 10n], "x2.5": [25n, 10n], x3: [3n, 1n], x4: [4n, 1n] };
const SHARES: Partial<Record<PresetKind, bigint>> = { p25: 25n, p33: 33n, p50: 50n, p75: 75n, pot: 100n };

export function presetAmount(kind: PresetKind, c: SizingContext): bigint {
  if (kind === "allin") return c.max;
  const multiple = MULTIPLES[kind];
  if (multiple) return clamp((c.betToMatch * multiple[0]) / multiple[1], c.min, c.max);
  const share = SHARES[kind] ?? 100n;
  const toCall = c.betToMatch > c.myStreetBet ? c.betToMatch - c.myStreetBet : 0n;
  // A pot-sized raise: match the bet, then add the pot as it stands after that call.
  return clamp(c.betToMatch + (share * (c.pot + toCall)) / 100n, c.min, c.max);
}

const MAX_SLIDER_STEPS = 10_000n;

export interface SliderScale {
  steps: number;
  step: bigint;
}

/** The slider moves in small blinds, coarser when the range would need more than 10,000 stops. */
export function sliderScale(min: bigint, max: bigint, smallBlind: bigint): SliderScale {
  if (max <= min) return { steps: 0, step: 1n };
  const coarse = (max - min) / MAX_SLIDER_STEPS;
  const step = smallBlind > coarse ? smallBlind : coarse > 0n ? coarse : 1n;
  const whole = (max - min) / step;
  return { steps: Number(whole * step < max - min ? whole + 1n : whole), step };
}

export const sliderToAmount = (index: number, min: bigint, max: bigint, scale: SliderScale): bigint =>
  index >= scale.steps ? max : clamp(min + BigInt(index) * scale.step, min, max);

export const amountToSlider = (amount: bigint, min: bigint, scale: SliderScale): number =>
  scale.steps === 0 ? 0 : Math.min(scale.steps, Math.max(0, Number((amount - min) / scale.step)));
