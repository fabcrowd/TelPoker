// Which step of the way to a seat is in which state. Pure, so every combination can be tested without a wallet or a server.
import { parseWeiString, TEL_DECIMALS, type LobbyTableView } from "@telcoinpoker/shared";

export type StepState = "done" | "todo" | "attention";
export type StepId = "wallet" | "network" | "signIn" | "tel" | "play";

/** `app`: the wallet is the MetaMask app, reached from a phone browser that has none in the page. */
export type WalletFact = { kind: "checking" } | { kind: "none"; app?: boolean } | { kind: "found"; name: string | null; app?: boolean };
export type NetworkFact = "unknown" | "on" | "off" | "refused";

export interface OnboardingFacts {
  wallet: WalletFact;
  network: NetworkFact;
  signedIn: boolean;
  /** Null while it cannot be read. */
  walletWei: bigint | null;
  lobbyWei: bigint | null;
  neededWei: bigint;
  claimed: boolean;
  /** Whether a claim would be sent now; null while the server has not said. */
  claimable: boolean | null;
  seated: boolean;
}

/** Our own cushion on top of a buy-in, so the deposit transaction can pay its gas. Gas on Adiri costs far less than this. */
export const GAS_MARGIN_WEI = 10n ** BigInt(TEL_DECIMALS - 3);

export function neededWei(tables: readonly LobbyTableView[]): bigint {
  const buyIns = tables.map((t) => parseWeiString(t.minBuyIn));
  const smallest = buyIns.reduce<bigint | null>((min, wei) => (min === null || wei < min ? wei : min), null);
  return (smallest ?? 0n) + GAS_MARGIN_WEI;
}

function telState(f: OnboardingFacts): StepState {
  if (f.seated) return "done";
  // The lobby balance pays a buy-in without gas; anything still in the wallet has to be deposited first.
  const lobby = f.lobbyWei ?? 0n;
  if (f.lobbyWei !== null && lobby >= f.neededWei - GAS_MARGIN_WEI) return "done";
  if (f.walletWei !== null && lobby + f.walletWei >= f.neededWei) return "done";
  // Short of TEL and nothing left for this page to send: the player has to get it elsewhere.
  const stuck = f.signedIn && f.walletWei !== null && (f.claimed || f.claimable === false);
  return stuck ? "attention" : "todo";
}

/**
 * Whether the network is something the player can act on here. The MetaMask app is asked to add or switch to it when a transaction needs
 * it, and a signed-in player whose wallet cannot be seen has no wallet here to put on it.
 */
export function networkApplies(wallet: WalletFact, signedIn: boolean): boolean {
  if (wallet.kind === "checking") return true;
  return !wallet.app && !(wallet.kind === "none" && signedIn);
}

function networkState(f: OnboardingFacts): StepState {
  if (!networkApplies(f.wallet, f.signedIn)) return "done";
  if (f.wallet.kind !== "found") return "todo";
  if (f.network === "on") return "done";
  return f.network === "refused" ? "attention" : "todo";
}

/** Signing in took a wallet. A phone that can reach the app has one to offer, so its missing wallet is no warning. */
function walletState({ wallet, signedIn }: OnboardingFacts): StepState {
  if (signedIn || wallet.kind === "found") return "done";
  return wallet.kind === "none" && !wallet.app ? "attention" : "todo";
}

export function stepStates(f: OnboardingFacts): Record<StepId, StepState> {
  return {
    wallet: walletState(f),
    network: networkState(f),
    signIn: f.signedIn ? "done" : "todo",
    tel: telState(f),
    play: f.seated ? "done" : "todo",
  };
}

export const allDone = (states: Record<StepId, StepState>): boolean => Object.values(states).every((s) => s === "done");

/** A seated player has most likely finished, and must not see the steps flash by while the facts come in. Anyone else sees them at once. */
export const stepsShown = ({ states, seatedAt, settled }: { states: Record<StepId, StepState>; seatedAt: number | null; settled: boolean }): boolean =>
  !allDone(states) && !(seatedAt !== null && !settled);

const PATH: readonly StepId[] = ["wallet", "network", "signIn", "tel", "play"];

export interface PathStep {
  id: StepId;
  done: boolean;
  /** The first step on the page that is not done. */
  current: boolean;
}

/** The whole path, whatever is on the page: a step is only left out once it is finished, so a hidden one counts as done. `without` is no part of this player's path. */
export function progress(states: Record<StepId, StepState>, shown: readonly (StepId | null)[], without: StepId | null = null): PathStep[] {
  const current = PATH.find((id) => shown.includes(id) && states[id] !== "done");
  return PATH.filter((id) => id !== without).map((id) => ({ id, done: !shown.includes(id) || states[id] === "done", current: id === current }));
}
