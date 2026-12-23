// A player's chosen portrait (PLAN 3.11). It is display-only, like the country.
// The code is six option numbers joined by dots, one per part in the order of PORTRAIT_PARTS, for example "3.0.5.2.9.1".
// The drawings and colours behind the numbers live in the web app (web/src/components/table/Portrait.tsx).

export const PORTRAIT_PARTS = ["disc", "coat", "skin", "hair", "hairColour", "detail"] as const;
export type PortraitPart = (typeof PORTRAIT_PARTS)[number];
export type PortraitChoice = Readonly<Record<PortraitPart, number>>;

/** How many options each part has. Stored codes hold option numbers: append new options, never remove or reorder one. */
export const PORTRAIT_OPTION_COUNTS: PortraitChoice = { disc: 14, coat: 13, skin: 9, hair: 7, hairColour: 10, detail: 7 };

/** Six numbers of at most two digits and five dots. */
export const MAX_PORTRAIT_CODE_LENGTH = 17;

// No leading zeros, so every portrait has exactly one code.
const CODE_SHAPE = /^(?:0|[1-9]\d?)(?:\.(?:0|[1-9]\d?)){5}$/;

/** The parts a code names, or null when it is not a code or names an option that does not exist. */
export function parsePortrait(code: string): PortraitChoice | null {
  if (!CODE_SHAPE.test(code)) return null;
  const numbers = code.split(".").map(Number);
  const entries = PORTRAIT_PARTS.map((part, i) => [part, numbers[i] as number] as const);
  if (entries.some(([part, n]) => n >= PORTRAIT_OPTION_COUNTS[part])) return null;
  return Object.fromEntries(entries) as Record<PortraitPart, number>;
}

export function formatPortrait(choice: PortraitChoice): string {
  return PORTRAIT_PARTS.map((part) => choice[part]).join(".");
}

export const isPortraitCode = (code: string): boolean => parsePortrait(code) !== null;
