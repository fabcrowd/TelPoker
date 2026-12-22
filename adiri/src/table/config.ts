import { parseEther } from "viem";

// Table and run parameters of the chain-only slice test. TEL amounts are wei (bigint).

/** One big blind is 0.001 test TEL, so the whole run needs well under 1 test TEL (see fund.ts for the exact number). */
export const BIG_BLIND_WEI = parseEther("0.001");
export const SMALL_BLIND_WEI = BIG_BLIND_WEI / 2n;
export const MIN_BUY_IN_WEI = 20n * BIG_BLIND_WEI;
export const MAX_BUY_IN_WEI = 100n * BIG_BLIND_WEI;
export const MAX_SEATS = 6;
export const RAKE_BPS = 500;
/** Two big blinds: reached by an all-in pot (contested 0.12 TEL x 5% = 0.006), not by a small pot, so both paths run. */
export const RAKE_CAP_WEI = 2n * BIG_BLIND_WEI;

/**
 * Table timeouts in seconds of block.timestamp (the contract compares timestamps, not block counts). Adiri makes no
 * block while no transaction waits, so the server and the run send the gated call themselves once the deadline has
 * passed. The server refuses a table with actTimeout under 15 s or seedTimeout under its seed wait (20 s) plus 10 s.
 * Real: a person needs at least 45 s to act. Fork: shorter, so the deliberate-timeout and force-exit scenarios stay quick.
 */
export const ACT_TIMEOUT_SECONDS = { fork: 30, real: 45 } as const;
export const SEED_TIMEOUT_SECONDS = { fork: 40, real: 45 } as const;
export const SETTLE_TIMEOUT_SECONDS = { fork: 45, real: 60 } as const;

/** Per-hand fee in wei, debited from every dealt-in seat. A test value, not derived from gas cost: 1/100 of a big blind. */
export const HAND_FEE_WEI = 10n ** 13n;

/** Each player's session key lasts this long; deadlines of signed messages use the same window. */
export const SESSION_WINDOW_SECONDS = 86_400n;

export const PLAYER_COUNT = 3;
/** Stacks bought in first: three different sizes, so the first all-in hand has two contested pot layers. */
export const INITIAL_BUY_INS_WEI: readonly bigint[] = [20n * BIG_BLIND_WEI, 50n * BIG_BLIND_WEI, 80n * BIG_BLIND_WEI];
/** Each player deposits this into the lobby once; later buy-ins come from the lobby. */
export const PLAYER_DEPOSIT_WEI = MAX_BUY_IN_WEI;
export const REBUY_WEI = 50n * BIG_BLIND_WEI;
/** Wallet funding per player: the deposit plus slack for its own fees. */
export const PLAYER_FUNDING_WEI = PLAYER_DEPOSIT_WEI + parseEther("0.02");
export const RELAYER_FUNDING_WEI = parseEther("0.005");
/** What the test wallet keeps for its own gas (deploys, setup, funding transfers). */
export const OPERATOR_RESERVE_WEI = parseEther("0.005");

export const RANDOM_HANDS = 6;

/** Explicit gas limits: they bound the spend. Observed gas per kind is reported by every run. */
export const GAS = {
  deployRegistry: 1_000_000n,
  deployVault: 2_000_000n,
  deployLedger: 8_000_000n,
  setTableVault: 100_000n,
  setFlags: 100_000n,
  createTable: 400_000n,
  deposit: 250_000n,
  buyIn: 600_000n,
  requestLeave: 300_000n,
  openHand: 1_500_000n,
  startHand: 900_000n,
  postBlind: 250_000n,
  dealStreet: 300_000n,
  act: 400_000n,
  timeout: 400_000n,
  settle: 3_000_000n,
  sweepRake: 150_000n,
  claimHandFees: 150_000n,
  withdraw: 150_000n,
  transfer: 21_000n,
} as const;
