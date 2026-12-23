// A seat that ran out of chips, or was claimed from a house bot, is kept for its player for a moment (PLAN 3.12). The contract has
// already freed it, so the hold is only the table service's promise: every buy-in goes through its relayer. Memory only; nothing here blocks a hand or an exit.
import type { SeatHoldView } from "@telcoinpoker/shared";
import type { Address } from "viem";

interface Hold extends SeatHoldView {
  owner: string;
  timer: ReturnType<typeof setTimeout>;
}

export class SeatHolds {
  /** Keyed by owner, lower case: a player has at most one seat at a table. */
  readonly #holds = new Map<string, Hold>();

  constructor(
    private readonly options: { ms: number; now: () => number; changed: () => void },
  ) {}

  add(seat: number, owner: Address, username: string, claim = false, claimId?: string): void {
    const who = owner.toLowerCase();
    this.#drop(who);
    const timer = setTimeout(() => {
      this.#holds.delete(who);
      this.options.changed();
    }, this.options.ms);
    this.#holds.set(who, { seat, username, owner: who, untilMs: this.options.now() + this.options.ms, timer, ...(claim ? { claim } : {}), ...(claimId === undefined ? {} : { claimId }) });
  }

  /** True while the seat is held for somebody other than `owner`. */
  blocks(seat: number, owner: Address): boolean {
    return this.#live().some((h) => h.seat === seat && h.owner !== owner.toLowerCase());
  }

  has(owner: Address): boolean {
    return this.#live().some((h) => h.owner === owner.toLowerCase());
  }

  release(owner: Address): void {
    if (this.#drop(owner.toLowerCase())) this.options.changed();
  }

  clear(): void {
    for (const who of [...this.#holds.keys()]) this.#drop(who);
  }

  view(): SeatHoldView[] {
    return this.#live().map(({ seat, username, untilMs, claim, claimId }) => ({
      seat,
      username,
      untilMs,
      ...(claim === undefined ? {} : { claim }),
      ...(claimId === undefined ? {} : { claimId }),
    }));
  }

  #live(): Hold[] {
    const now = this.options.now();
    return [...this.#holds.values()].filter((h) => h.untilMs > now);
  }

  #drop(who: string): boolean {
    const hold = this.#holds.get(who);
    if (hold === undefined) return false;
    clearTimeout(hold.timer);
    return this.#holds.delete(who);
  }
}
