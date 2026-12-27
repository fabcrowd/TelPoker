// The vote of one table: who may vote, the count, and how it ends. It decides nothing about the chain: a passed motion is handed to
// the table loop, which carries it out between hands. Only people seated at the table are ever on a roll; house bots never are.
import type { LastVoteView, Motion, VoteView } from "@telcoinpoker/shared";
import type { Address } from "viem";
import { OK, refuse, type Reply } from "./handPlay";

export const VOTE_MS = 30_000;
/** After a vote of theirs failed, a player waits this long before starting another. */
export const VOTE_COOLDOWN_MS = 60_000;

export interface Voter {
  owner: Address;
  username: string;
}

/** What a motion is about, in the words the page needs. */
export interface MotionFacts {
  motion: Motion;
  /** The bot to remove; null for the blinds and for bringing a bot in. */
  bot: Voter | null;
}

interface OpenVote extends MotionFacts {
  id: string;
  startedBy: string;
  starter: string;
  endsAtMs: number;
  /** Lower-case address to the voter, and the ballot once cast. */
  roll: Map<string, { username: string; yes: boolean | null }>;
}

export interface TableVotesDeps {
  now: () => number;
  /** Something the page shows changed. */
  changed: () => void;
  /** False when the table could not carry the motion out any more: the vote is then shown as not passed. */
  passed: (facts: MotionFacts) => boolean | void;
}

const lower = (a: string): string => a.toLowerCase();
/** More than half. */
export const votesNeeded = (voters: number): number => Math.floor(voters / 2) + 1;

export class TableVotes {
  #open: OpenVote | null = null;
  #last: LastVoteView | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #nextId = 1;
  readonly #failedAt = new Map<string, number>();
  /** The same starters by name, for the page. */
  readonly #names = new Map<string, string>();

  constructor(private readonly deps: TableVotesDeps) {}

  /** Opens a vote with the starter's own yes in it. `roll` is everyone who may vote, the starter included. */
  start(starter: Voter, facts: MotionFacts, roll: readonly Voter[]): Reply {
    if (this.#open !== null) return refuse("REJECTED", "Another vote is running. Wait until it ends.");
    const now = this.deps.now();
    for (const [who, at] of this.#failedAt) if (now - at >= VOTE_COOLDOWN_MS) this.#failedAt.delete(who);
    if (this.#failedAt.has(lower(starter.owner))) return refuse("RATE_LIMITED", "Your last vote did not pass. Wait a minute before you start another.");
    this.#open = {
      ...facts,
      id: `${now}-${this.#nextId++}`,
      startedBy: starter.username,
      starter: lower(starter.owner),
      endsAtMs: now + VOTE_MS,
      roll: new Map(roll.map((v) => [lower(v.owner), { username: v.username, yes: lower(v.owner) === lower(starter.owner) ? true : null }])),
    };
    this.#timer = setTimeout(() => this.#end(false), VOTE_MS);
    this.#timer.unref();
    this.#count();
    this.deps.changed();
    return OK;
  }

  cast(owner: Address, id: string, yes: boolean): Reply {
    const vote = this.#open;
    if (vote === null || vote.id !== id) return refuse("STALE", "That vote is over.");
    const voter = vote.roll.get(lower(owner));
    if (voter === undefined) return refuse("REJECTED", "Only the players who were seated and connected when this vote started can vote in it.");
    if (voter.yes !== null) return refuse("REJECTED", "You already voted.");
    voter.yes = yes;
    this.#count();
    this.deps.changed();
    return OK;
  }

  /** Takes everyone off the roll who no longer holds a seat, and drops a vote about a bot that has gone by itself. */
  retain(seated: ReadonlySet<string>): void {
    const vote = this.#open;
    if (vote === null) return;
    if (vote.bot !== null && !seated.has(lower(vote.bot.owner))) return this.cancel();
    for (const who of vote.roll.keys()) if (!seated.has(who)) vote.roll.delete(who);
    this.#count();
  }

  /** Ends the open vote without a result. */
  cancel(): void {
    this.#stopTimer();
    this.#open = null;
  }

  /** Who may not start a vote yet, and from when they may. */
  waits(): { username: string; untilMs: number }[] {
    const now = this.deps.now();
    return [...this.#failedAt]
      .filter(([, at]) => now - at < VOTE_COOLDOWN_MS)
      .map(([who, at]) => ({ username: this.#names.get(who) ?? "", untilMs: at + VOTE_COOLDOWN_MS }));
  }

  view(): { open: VoteView | null; last: LastVoteView | null } {
    const vote = this.#open;
    if (vote === null) return { open: null, last: this.#last };
    const voters = [...vote.roll.values()];
    return {
      last: this.#last,
      open: {
        id: vote.id,
        motion: vote.motion,
        bot: vote.bot?.username ?? null,
        startedBy: vote.startedBy,
        voters: voters.map((v) => v.username),
        yes: voters.filter((v) => v.yes === true).map((v) => v.username),
        no: voters.filter((v) => v.yes === false).map((v) => v.username),
        needed: votesNeeded(voters.length),
        endsAtMs: vote.endsAtMs,
      },
    };
  }

  /** Ends the vote as soon as its result cannot change any more. */
  #count(): void {
    if (this.#open === null) return;
    const ballots = [...this.#open.roll.values()].map((v) => v.yes);
    const needed = votesNeeded(ballots.length);
    const yes = ballots.filter((b) => b === true).length;
    const no = ballots.filter((b) => b === false).length;
    if (yes >= needed) this.#end(true);
    else if (ballots.length - no < needed) this.#end(false);
  }

  #end(passed: boolean): void {
    const vote = this.#open;
    if (vote === null) return;
    this.cancel();
    const { motion, bot } = vote;
    const ballots = [...vote.roll.values()];
    const done = passed && this.deps.passed({ motion, bot }) !== false;
    this.#last = { id: vote.id, motion, bot: bot?.username ?? null, passed: done, endedAtMs: this.deps.now(), yes: ballots.filter((v) => v.yes === true).length, needed: votesNeeded(ballots.length) };
    // The wait is for a vote the players turned down, not for one that came too late.
    if (!passed) {
      this.#failedAt.set(vote.starter, this.deps.now());
      this.#names.set(vote.starter, vote.startedBy);
    }
    this.deps.changed();
  }

  #stopTimer(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }
}
