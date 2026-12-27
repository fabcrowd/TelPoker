export type Street = "preflop" | "flop" | "turn" | "river";

export type ActionType =
  | "postSmallBlind"
  | "postBigBlind"
  | "fold"
  | "check"
  | "call"
  | "bet"
  | "raise";

export interface HandAction {
  street: Street;
  seat: number;
  type: ActionType;
  /** Chips this action adds; 0n for fold and check. */
  amountWei: bigint;
  allIn?: boolean;
}

export interface HandSeat {
  seat: number;
  /** Lowercase address. */
  player: `0x${string}`;
}

export interface HandResult {
  seat: number;
  committedWei: bigint;
  /** Awarded from pots, after rake. */
  collectedWei: bigint;
}

export interface HandRecord {
  handId: string;
  tableId: string;
  endedAt: Date;
  bigBlindWei: bigint;
  lastStreetDealt: Street;
  seats: HandSeat[];
  actions: HandAction[];
  showdownSeats: number[];
  results: HandResult[];
  rakeWei: bigint;
}

export interface PlayerHandFacts {
  handId: string;
  player: `0x${string}`;
  endedAt: Date;
  vpip: boolean;
  pfr: boolean;
  threeBetOpp: boolean;
  threeBet: boolean;
  cbetOpp: boolean;
  cbet: boolean;
  aggPostflop: number;
  callsPostflop: number;
  sawFlop: boolean;
  wentToShowdown: boolean;
  wonAtShowdown: boolean;
  wonWhenSawFlop: boolean;
  netWei: bigint;
  netCentiBb: bigint;
}

export interface StatSums {
  hands: number;
  vpip: number;
  pfr: number;
  threeBetOpp: number;
  threeBet: number;
  cbetOpp: number;
  cbet: number;
  aggPostflop: number;
  callsPostflop: number;
  sawFlop: number;
  wentToShowdown: number;
  wonAtShowdown: number;
  wonWhenSawFlop: number;
  netWei: bigint;
  netCentiBb: bigint;
  /** The hands `netCentiBb` sums over, when tournament hands make it fewer than `hands`. */
  bbHands?: number;
}

export type { PlayerStats } from "@telcoinpoker/shared";
