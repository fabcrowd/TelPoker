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
