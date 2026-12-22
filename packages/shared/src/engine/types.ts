// Types shared by the hand engine. Phase and action numbers match HandLedger (PLAN 3.12).

export const Phase = {
  None: 0,
  Opened: 1,
  Blinds: 2,
  AwaitDeal: 3,
  Betting: 4,
  AwaitSettle: 5,
  Settled: 6,
  Voided: 7,
} as const;
export type PhaseValue = (typeof Phase)[keyof typeof Phase];

export const ActionKind = {
  Fold: 0,
  Check: 1,
  Call: 2,
  RaiseTo: 3,
} as const;
export type ActionValue = (typeof ActionKind)[keyof typeof ActionKind];

export const MIN_SEATS = 2;
export const MAX_SEATS = 9;
export const LAST_STREET = 3;
export const BPS_DENOMINATOR = 10_000n;

export interface HandConfig {
  readonly smallBlind: bigint;
  readonly bigBlind: bigint;
  readonly rakeBps: number;
  readonly rakeCap: bigint;
  /**
   * Wei debited from every dealt-in seat before the blinds, held for the hand, and kept by the table at settle
   * (refunded on a void). Absent means 0n. A seat whose stack is at or below it is not dealt in.
   */
  readonly handFee?: bigint;
}

/** One seat of the snapshot taken at openHand, in ascending table seat number. */
export interface SeatSnapshot {
  readonly seat: number;
  readonly stack: bigint;
}

export interface HandState {
  readonly config: HandConfig;
  /** Table seat number per snapshot position. */
  readonly seatNumbers: readonly number[];
  /** Stacks of the dealt-in seats before the hand fee was taken. */
  readonly startStacks: readonly bigint[];
  readonly phase: PhaseValue;
  /** Street being played, or the street whose deal is awaited (0 preflop .. 3 river). */
  readonly street: number;
  readonly buttonPos: number;
  readonly smallBlindPos: number;
  readonly bigBlindPos: number;
  /** Blinds posted so far, 0 to 2. */
  readonly blindsPosted: number;
  readonly toAct: number | null;
  readonly betToMatch: bigint;
  readonly lastFullRaise: bigint;
  readonly nextSeq: number;
  readonly stacks: readonly bigint[];
  /** Whole-hand commitment per position. */
  readonly committed: readonly bigint[];
  readonly streetCommitted: readonly bigint[];
  readonly folded: readonly boolean[];
  /** Acted since the last full raise (or street start). */
  readonly acted: readonly boolean[];
  /** Community cards dealt: 0, 3, 4 or 5. */
  readonly boardCount: number;
  readonly flopDealt: boolean;
}

export interface LegalActions {
  readonly fold: boolean;
  readonly check: boolean;
  /** Chips the call pays (already capped at the stack), or null when nothing is owed. */
  readonly call: bigint | null;
  /** Total street commitment after the raise. min equals max for a short all-in. */
  readonly raiseTo: { readonly min: bigint; readonly max: bigint } | null;
}

export interface ActionInput {
  readonly pos: number;
  readonly action: ActionValue;
  /** 0n except for raise-to. */
  readonly amount: bigint;
}

export interface BlindPosted {
  readonly pos: number;
  readonly amount: bigint;
  readonly kind: "small" | "big";
}

export type IllegalActionCode =
  | "bad-config"
  | "wrong-phase"
  | "wrong-position"
  | "wrong-street"
  | "bad-action"
  | "bad-amount";

export class IllegalActionError extends Error {
  readonly code: IllegalActionCode;

  constructor(code: IllegalActionCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "IllegalActionError";
    this.code = code;
  }
}
