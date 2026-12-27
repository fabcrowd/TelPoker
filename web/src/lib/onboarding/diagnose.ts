// The first thing that keeps a visitor from a seat. Pure, so every case can be tested without a wallet or a server.
import { parseWeiString, type LobbyTableView, type MyAccount } from "@telcoinpoker/shared";
import { botSeatsToTake, hasFreeSeat, isOpen } from "../lobby/tables";
import { GAS_MARGIN_WEI } from "./steps";
import type { Onboarding } from "./useOnboarding";

export type Diagnosis =
  | { kind: "checking" | "wallet" | "network" | "signIn" | "otherAccount" | "username" | "noTables" | "noSeat" | "unreadable" | "getTel" }
  /** `held`: the player does not sit there, a seat is held for them. */
  | { kind: "seated"; tableId: number; held: boolean }
  /** Enough in the wallet, too little in the lobby balance. */
  | { kind: "deposit"; tableId: number }
  /** `botSeat`: the table is full and the seat to be had is a house bot's. */
  | { kind: "ready"; tableId: number; botSeat?: true };

const minBuyIn = (table: LobbyTableView): bigint => parseWeiString(table.minBuyIn);

/** The open table with the smallest buy-in, among those with a free seat if there are any, else those with a bot seat to take. */
export function cheapestTable(tables: readonly LobbyTableView[]): LobbyTableView | null {
  const free = tables.filter(hasFreeSeat);
  const takeable = tables.filter((t) => botSeatsToTake(t) > 0);
  return (free.length > 0 ? free : takeable.length > 0 ? takeable : tables.filter(isOpen)).reduce<LobbyTableView | null>((best, t) => (best === null || minBuyIn(t) < minBuyIn(best) ? t : best), null);
}

type Facts = Pick<Onboarding, "states" | "wallet" | "network" | "balances" | "seatedAt" | "seatHeld" | "settled" | "walletAccount">;

export function diagnose({ states, wallet, balances, seatedAt, seatHeld, settled, walletAccount }: Facts, me: MyAccount | null, tables: readonly LobbyTableView[]): Diagnosis {
  // A signed-in player is not asked for a wallet: signing in took one.
  if (wallet.kind === "none" && me === null) return { kind: "wallet" };
  if (!settled) return { kind: "checking" };
  if (seatedAt !== null) return { kind: "seated", tableId: seatedAt, held: seatHeld };
  if (states.network !== "done") return { kind: "network" };
  if (states.signIn !== "done" || me === null) return { kind: "signIn" };
  // Its balances are not the ones shown here, and a deposit has to come from the signed-in account.
  if (walletAccount !== null && walletAccount.toLowerCase() !== me.address.toLowerCase()) return { kind: "otherAccount" };
  if (me.profile === null) return { kind: "username" };
  const table = cheapestTable(tables);
  if (table === null) return { kind: "noTables" };
  if (balances === null) return { kind: "unreadable" };
  const short = minBuyIn(table) - balances.lobby;
  if (short > 0n) return balances.wallet >= short + GAS_MARGIN_WEI ? { kind: "deposit", tableId: table.id } : { kind: "getTel" };
  if (hasFreeSeat(table)) return { kind: "ready", tableId: table.id };
  return botSeatsToTake(table) > 0 ? { kind: "ready", tableId: table.id, botSeat: true } : { kind: "noSeat" };
}
