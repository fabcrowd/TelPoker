import type { Page } from "@playwright/test";
import type { ChainReader } from "./chainView.js";
import type { Film } from "./film.js";
import type { Player } from "./player.js";
import type { Plan } from "./policy.js";
import type { Shots } from "./shots.js";

/** What the run shares between its parts. */
export interface RunEnv {
  players: Player[];
  spectator: Page;
  reader: ChainReader;
  shots: Shots;
  bigBlind: bigint;
  rng: () => number;
  print: (line: string) => void;
  /** Sends test TEL from the test wallet to a player whose wallet and lobby cannot cover the minimum buy-in. */
  topUp: (p: Player, wei: bigint) => Promise<void>;
  /** Open table on the real chain: the audit judges a voided hand (see outsiderVoids), so the pages are not asked for its result. */
  auditJudgesVoids?: boolean;
  /** Film mode (`--film`): frames for a person to review. Reads pages only; never part of a pass or fail decision. */
  film?: Film;
}

/** What the run counted, for the audit's comparison and the results file. */
export interface RunStats {
  /** Hand ids any page showed. */
  handsSeen: Set<string>;
  /** Hands whose result panel appeared on every page. */
  resultsSeen: Set<string>;
  latenciesMs: number[];
  deckChecksOk: number;
  deckChecksBad: number;
  violations: string[];
  /** Milestone screenshots already taken. */
  shotsTaken: Set<string>;
}

export interface HandRec {
  id: string;
  plan: Plan;
  startedAt: number;
  /** Players that saw their own hole cards and a matching commitment. */
  holes: Set<number>;
  /** Table seats of the hand's snapshot, once read from the chain. */
  participants: number[] | null;
  shortSeat: number | null;
  raisedOver: boolean;
  timeoutDone: boolean;
  waiting: { idx: number; since: number } | null;
  leaver: number | null;
}

export function newStats(): RunStats {
  return { handsSeen: new Set(), resultsSeen: new Set(), latenciesMs: [], deckChecksOk: 0, deckChecksBad: 0, violations: [], shotsTaken: new Set() };
}

export function newHand(id: string, plan: Plan): HandRec {
  return { id, plan, startedAt: Date.now(), holes: new Set(), participants: null, shortSeat: null, raisedOver: false, timeoutDone: false, waiting: null, leaver: null };
}

/** Screenshots of every page, once per milestone name. */
export async function milestone(env: RunEnv, stats: RunStats, name: string): Promise<void> {
  if (stats.shotsTaken.has(name)) return;
  stats.shotsTaken.add(name);
  await env.shots.take(name, [...env.players.map((p) => ({ name: p.label, page: p.page })), { name: "spectator", page: env.spectator }]);
}
