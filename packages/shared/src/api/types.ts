import type { CountryCode } from "../identity/countries.js";
import type { FaucetView } from "./faucet.js";

export type ApiErrorCode = "BAD_REQUEST" | "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "USERNAME_TAKEN" | "USERNAME_INVALID" | "COUNTRY_INVALID" | "PROFILE_EXISTS" | "NONCE_INVALID" | "SIGNATURE_INVALID" | "RATE_LIMITED" | "INTERNAL" | "FAUCET_OFF" | "FAUCET_CLAIMED" | "FAUCET_PENDING" | "FAUCET_UNAVAILABLE" | "FAUCET_DIRECT_OFF" | "FAUCET_DIRECT_REFUSED" | "FAUCET_AUTHORIZATION_INVALID";

/** The player's signed `AuthorizeSessionKey` (engine/eip712.ts). Its owner is always the signed-in address. Numbers are decimal strings. */
export interface FaucetSessionAuthorization {
  key: `0x${string}`;
  /** Unix seconds. */
  expiry: string;
  nonce: string;
  /** Unix seconds; at most an hour ahead. */
  deadline: string;
  signature: `0x${string}`;
}

/** The optional body of POST /api/faucet/claim. Without it the claim is a plain transfer to the wallet. */
export interface FaucetClaimBody {
  authorization?: FaucetSessionAuthorization;
}

/** How this server pays a claim straight into the lobby balance (PlayerVault.sponsorDeposit). */
export interface FaucetDirect {
  vault: `0x${string}`;
  /** The part of the claim that goes to the wallet; "0" when the amount owed is not above the set part. */
  toWalletWei: string;
  /** The longest session-key expiry, in seconds from now. */
  maxExpirySeconds: number;
}

/** What GET /api/faucet answers: `direct` is present only when this server can pay straight to the lobby balance. */
export interface FaucetDirectView extends FaucetView {
  direct?: FaucetDirect;
}
export type StatsPeriod = "7d" | "30d" | "all";
export const STATS_PERIODS: readonly StatsPeriod[] = ["7d", "30d", "all"];
export type LeaderboardMetric = "net" | "bb100" | "hands";
export const LEADERBOARD_METRICS: readonly LeaderboardMetric[] = ["net", "bb100", "hands"];
export const MIN_HANDS_FOR_WINRATE = 500; // BB/100 leaderboard eligibility
export interface ApiMeta { sampleData?: boolean; period?: StatsPeriod; metric?: LeaderboardMetric; limit?: number; total?: number;
  /** Leaderboard only: the signed-in caller's own entry, null when the caller is not ranked. Absent when signed out. */
  you?: LeaderboardEntry | null;
  /** Leaderboard only: when the counting last started over (ISO 8601). Absent when nobody is ranked. */
  since?: string;
  /** My hands only: pass as `before` for the next page, null on the last one. */
  nextBefore?: string | null;
}
export type ApiResponse<T> = { success: true; data: T; meta?: ApiMeta } | { success: false; error: { code: ApiErrorCode; message: string } };
export interface PublicPlayer { username: string; country: CountryCode; memberSince: string /* ISO 8601 */; bot: boolean /* a house bot at some table */;
  /** The portrait the player chose, as a code (identity/portrait.ts); null for the automatic one that follows the username. Absent from a server that predates portraits. */
  portrait?: string | null;
}
export interface PlayerStats {
  hands: number;
  netWei: string;        // decimal string of signed bigint wei, after rake
  bb100: number | null;  // big blinds won per 100 hands, null when hands = 0
  vpip: number | null; pfr: number | null; threeBet: number | null; cbet: number | null;
  wtsd: number | null; wsd: number | null; wwsf: number | null; // ratios 0..1, null when denominator is 0
  af: number | null;     // postflop (bets+raises)/calls, null when calls = 0
}
export interface PlayerProfileView { player: PublicPlayer; stats: PlayerStats }
export interface MyProfile extends PublicPlayer { showOnLeaderboards: boolean }
export interface MyAccount { address: `0x${string}`; profile: MyProfile | null }
export interface LeaderboardEntry { rank: number; username: string; country: CountryCode; hands: number; netWei: string; bb100: number | null; bot: boolean; /** As on `PublicPlayer`. */ portrait?: string | null }
/** GET /api/recap: the last 24 hours of hands with at least one person dealt in. No name, address, hand id or card. */
export interface RecapView {
  hands: number;
  /** Different people dealt in; house bots are not counted. */
  players: number;
  /** The largest pot in big blinds; null when no hand has a stored pot. Wei are decimal strings. */
  largestPot: { tableNumber: number; potWei: string; bigBlindWei: string } | null;
}
export interface UsernameAvailability { available: boolean; reason?: "invalid" | "reserved" | "taken" }
export interface ChallengeResponse { message: string }
/** One settled hand of the signed-in player (GET /api/me/hands). Cards are the table protocol's numbers 0..51. */
export interface MyHandView {
  handId: string;
  handNumber: string;
  tableId: string;
  tableNumber: number | null;
  endedAt: string /* ISO 8601 */;
  netWei: string /* decimal string of signed bigint wei */;
  bigBlindWei: string;
  /** The caller's own two cards; null when not stored. */
  holeCards: [number, number] | null;
  /** Empty when no board was dealt; null when not stored. */
  board: number[] | null;
  settleTxHash: string | null;
  source: "seed" | "chain";
}
/** Newest first; `meta.nextBefore` pages on. */
export type MyHandsResponse = ApiResponse<MyHandView[]>;
