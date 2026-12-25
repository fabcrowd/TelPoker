// Who has asked for which house bot's seat (PLAN 3.12 "Taking a bot's seat"). Bookkeeping only: the table loop removes the bot and
// holds the seat. Memory only, so a restart forgets every claim.
import type { SeatClaimView } from "@telcoinpoker/shared";
import type { Address } from "viem";
import type { ClaimBlocker } from "./types";

/** After a bot was removed for a player, that wallet may not claim again at this table for this long. */
export const CLAIM_COOLDOWN_MS = 5 * 60_000;

export const CLAIM_BLOCKED: Record<ClaimBlocker, string> = {
  staff: "This wallet cannot sit at a table.",
  paused: "Money coming in is paused right now.",
  flagged: "Your wallet is flagged, so it cannot add money to a table.",
  balance: "Add chips to your lobby balance first.",
  sessionKey: "Renew your session key first.",
};

export interface SeatClaim {
  seat: number;
  owner: Address;
  username: string;
  claimId?: string;
}

const lower = (owner: Address): string => owner.toLowerCase();

/** How long a seat is kept for a bot the players voted into it. */
export const BOT_KEEP_MS = 60_000;

/** Seats kept for a bot after a passed vote. Memory only, like the claims: a kept seat blocks no hand and no exit. */
export class BotKeeps {
  /** In the order they were made. */
  readonly #keeps = new Map<number, { untilMs: number; timer: ReturnType<typeof setTimeout> }>();

  constructor(private readonly options: { now: () => number; changed: () => void }) {}

  add(seat: number): void {
    this.#drop(seat);
    const timer = setTimeout(() => {
      this.#keeps.delete(seat);
      this.options.changed();
    }, BOT_KEEP_MS);
    timer.unref();
    this.#keeps.set(seat, { untilMs: this.options.now() + BOT_KEEP_MS, timer });
  }

  /**
   * Drops the keeps that ran out or whose seat is `taken`, then the newest ones until no more than `coming` are left. A seat that is
   * being bought into stays stored and is not returned.
   */
  trim(coming: number, taken: (seat: number) => boolean, buying: (seat: number) => boolean): number[] {
    const now = this.options.now();
    for (const [seat, { untilMs }] of this.#keeps) if (untilMs <= now || taken(seat)) this.#drop(seat);
    const open = this.seats().filter((seat) => !buying(seat));
    for (const seat of open.slice(Math.max(0, coming))) this.#drop(seat);
    return open.slice(0, Math.max(0, coming));
  }

  seats(): number[] {
    return [...this.#keeps.keys()];
  }

  clear(): void {
    for (const seat of this.seats()) this.#drop(seat);
  }

  #drop(seat: number): void {
    clearTimeout(this.#keeps.get(seat)?.timer);
    this.#keeps.delete(seat);
  }
}

export class SeatClaims {
  /** Keyed by owner, lower case: one claim per player at a table. In the order they were made. */
  readonly #claims = new Map<string, SeatClaim>();
  /** How often each owner took a claim back, so one still being checked is not stored after that. */
  readonly #epochs = new Map<string, number>();
  /** Owner to the time a bot was last removed for it. */
  readonly #removals = new Map<string, number>();

  constructor(private readonly options: { now: () => number }) {}

  epoch(owner: Address): number {
    return this.#epochs.get(lower(owner)) ?? 0;
  }

  /** Null when the owner took a claim back since `epoch` was read. */
  add(seat: number, owner: Address, username: string, epoch: number, claimId?: string): SeatClaim | null {
    if (epoch !== this.epoch(owner)) return null;
    const claim: SeatClaim = { seat, owner, username, ...(claimId === undefined ? {} : { claimId }) };
    this.#claims.set(lower(owner), claim);
    return claim;
  }

  of(owner: Address): SeatClaim | undefined {
    return this.#claims.get(lower(owner));
  }

  onSeat(seat: number): SeatClaim | undefined {
    return this.all().find((c) => c.seat === seat);
  }

  all(): SeatClaim[] {
    return [...this.#claims.values()];
  }

  /** False once the claim was cancelled, even if its owner claimed again. */
  has(claim: SeatClaim): boolean {
    return this.of(claim.owner) === claim;
  }

  /** The owner takes it back. True when there was one. */
  cancel(owner: Address): boolean {
    this.#epochs.set(lower(owner), this.epoch(owner) + 1);
    return this.#claims.delete(lower(owner));
  }

  /** Ends a claim the table is done with. */
  drop(claim: SeatClaim): void {
    if (this.has(claim)) this.#claims.delete(lower(claim.owner));
  }

  clear(): SeatClaim[] {
    const dropped = this.all();
    this.#claims.clear();
    return dropped;
  }

  noteRemoval(owner: Address): void {
    this.#removals.set(lower(owner), this.options.now());
  }

  removedLately(owner: Address): boolean {
    const at = this.#removals.get(lower(owner));
    return at !== undefined && this.options.now() - at < CLAIM_COOLDOWN_MS;
  }

  view(): SeatClaimView[] {
    return this.all().map(({ seat, username, claimId }) => ({ seat, username, ...(claimId === undefined ? {} : { claimId }) }));
  }
}
