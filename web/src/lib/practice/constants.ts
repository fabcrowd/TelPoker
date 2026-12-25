import { ADIRI_DISPLAY_UNIT, PERSONAS, type HandConfig, type Persona } from "@telcoinpoker/shared";

/** One chip as the site shows it on the test network, so the table components print round numbers. */
export const CHIP = ADIRI_DISPLAY_UNIT.weiPerUnit;

export const CONFIG: HandConfig = { smallBlind: 50n * CHIP, bigBlind: 100n * CHIP, rakeBps: 0, rakeCap: 0n };
export const STARTING_STACK = 10_000n * CHIP;
/** The stage's seat positions are tuned for six seats and for two, so two of the six stay empty. */
export const MAX_SEATS = 6;
export const HERO_SEAT = 0;
export const MAX_BOT_DELAY_MS = 1_500;

export interface Player {
  readonly seat: number;
  readonly username: string;
  /** Null for the visitor. */
  readonly persona: Persona | null;
}

/** In ascending seat order. All four are dealt into every hand, so a player's index is also the engine's position. */
export const PLAYERS: readonly Player[] = [
  { seat: HERO_SEAT, username: "You", persona: null },
  { seat: 1, username: "Ada", persona: PERSONAS.tag },
  { seat: 3, username: "Max", persona: PERSONAS.lag },
  { seat: 5, username: "Sam", persona: PERSONAS.station },
];
export const HERO_POS = 0;
