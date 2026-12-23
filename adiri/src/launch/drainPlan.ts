import { formatEther, getAddress, isAddress, zeroAddress, type Address } from "viem";
import { GAS } from "../table/config.js";
import { botSlots } from "./config.js";
import { botKeyName, type KeyName } from "./keys.js";

// The pure parts of launch:drain: the arguments, what moves from a key, and why nothing may be sent.

/** In the order they are drained: the operator last, because it pays for every top-up. */
export const DRAIN_GROUPS = ["faucet", "gifts", "bots", "relayer", "operator"] as const;
export type DrainGroup = (typeof DRAIN_GROUPS)[number];
export const DEFAULT_DRAIN_GROUPS: readonly DrainGroup[] = ["faucet", "gifts", "bots"];

export const DRAIN_HELP = [
  "usage: npm run launch:drain -- --return-to <address> --server-stopped --bots-stopped [--admin-stopped] [--dry-run] [--keys faucet,gifts,bots] [--dir <key folder> | --fork <folder>]",
  "Returns the test TEL of the helper keys to --return-to. A house bot first leaves its seat and withdraws its lobby balance, each with its own signature. Every wallet keeps at most the dust of its last transfer.",
  "--return-to is checksummed. --admin-stopped is needed while gifts is in the set. --dry-run reads and prints what would move and sends nothing.",
  "--keys names what is drained: faucet, gifts, bots (the default), relayer, operator. The relayer and the operator are never drained unless named: a live deployment needs their gas.",
  "Run it before a new deployment replaces the record: it reads the lobby balances and seats of the recorded contracts only.",
];

export interface DrainOptions {
  returnTo: Address;
  groups: DrainGroup[];
  dryRun: boolean;
}

function groupsOf(text: string | undefined): DrainGroup[] {
  if (text === undefined) return [...DEFAULT_DRAIN_GROUPS];
  const named = text.split(",");
  for (const [i, name] of named.entries()) {
    if (!(DRAIN_GROUPS as readonly string[]).includes(name)) throw new Error(`unknown key group "${name}"; use a comma-separated list of ${DRAIN_GROUPS.join(", ")}`);
    if (named.indexOf(name) !== i) throw new Error(`the key group "${name}" is named twice`);
  }
  return DRAIN_GROUPS.filter((group) => named.includes(group));
}

/** The checked arguments, or an error before anything is read. */
export function drainOptions(flags: ReadonlyMap<string, string>): DrainOptions {
  const to = flags.get("--return-to");
  if (to === undefined) throw new Error("--return-to is needed: the checksummed address the test TEL goes to");
  if (!isAddress(to, { strict: false }) || getAddress(to) !== to) throw new Error(`--return-to must be a checksummed address, not ${to}`);
  if (to === zeroAddress) throw new Error("--return-to is the zero address");
  if (!flags.has("--server-stopped")) throw new Error("say that the server is stopped with --server-stopped. Nothing was sent.");
  if (!flags.has("--bots-stopped")) throw new Error("say that the bots are stopped with --bots-stopped. Nothing was sent.");
  const groups = groupsOf(flags.get("--keys"));
  if (groups.includes("gifts") && !flags.has("--admin-stopped")) throw new Error("the admin process sends from the gifts key: stop it and say so with --admin-stopped, or leave gifts out with --keys. Nothing was sent.");
  return { returnTo: to, groups, dryRun: flags.has("--dry-run") };
}

/** The key files of these groups; one per house bot of the record's tables. */
export function drainKeys(groups: readonly DrainGroup[], tables: readonly { id: number; config: { houseBots?: number | undefined } }[]): KeyName[] {
  return groups.flatMap((group): KeyName[] => (group === "bots" ? botSlots(tables).map((slot) => botKeyName(slot.bot)) : [group]));
}

export function returnRefusal(to: Address, keys: readonly { name: KeyName; address: Address }[], contracts: readonly Address[]): string | null {
  const same = (address: Address): boolean => address.toLowerCase() === to.toLowerCase();
  const own = keys.find((key) => same(key.address));
  if (own !== undefined) return `--return-to is the ${own.name} key, which is being drained. Nothing was sent.`;
  return contracts.some(same) ? `--return-to ${to} is a contract of this deployment. Nothing was sent.` : null;
}

/** What the chain says about one key. */
export interface KeyState {
  walletWei: bigint;
  /** Its balance in the PlayerVault. */
  lobbyWei: bigint;
  seats: readonly { table: number; stack: bigint }[];
  /** Nonces of the latest block and of the pending one. */
  mined: number;
  pending: number;
}

export type KeyPlan =
  | { kind: "drain"; atLeastWei: bigint }
  | { kind: "nothing" }
  | { kind: "short"; needWei: bigint }
  | { kind: "pending"; count: number };

/** `atLeastWei` counts every step at its gas limit; the gas not used stays with the wallet until the transfer takes it too. */
export function planKey(state: KeyState, maxFeePerGas: bigint): KeyPlan {
  if (state.pending !== state.mined) return { kind: "pending", count: state.pending - state.mined };
  const inVault = state.seats.reduce((sum, seat) => sum + seat.stack, state.lobbyWei);
  const usesVault = state.seats.length > 0 || state.lobbyWei > 0n;
  // Leaving and withdrawing are paid from the wallet. The last transfer can be paid from what was withdrawn.
  const exitCost = (BigInt(state.seats.length) * GAS.requestLeave + (usesVault ? GAS.withdraw : 0n)) * maxFeePerGas;
  if (state.walletWei < exitCost) return { kind: "short", needWei: exitCost };
  const atLeastWei = state.walletWei + inVault - exitCost - GAS.transfer * maxFeePerGas;
  return atLeastWei > 0n ? { kind: "drain", atLeastWei } : { kind: "nothing" };
}

const tel = (wei: bigint): string => `${formatEther(wei)} test TEL`;

/** One key's line: what it holds and what happens to it. `targetArgs` repeats --dir or --fork in the command it names. */
export function planLine(name: KeyName, address: Address, state: KeyState, plan: KeyPlan, targetArgs: string): string {
  const seats = state.seats.map((seat) => `${tel(seat.stack)} in a seat at table ${seat.table}`);
  const holds = [`wallet ${tel(state.walletWei)}`, `lobby ${tel(state.lobbyWei)}`, ...seats].join(", ");
  const head = `${name} ${address}: ${holds}`;
  if (plan.kind === "drain") return `${head} -> at least ${tel(plan.atLeastWei)} goes to the return address`;
  if (plan.kind === "nothing") return `${head} -> nothing to send (no more than the gas of the transfer)`;
  if (plan.kind === "pending") return `${head} -> NOT drained: ${plan.count} transaction(s) wait for a block, so a process may still be running`;
  const more = `${head} -> NOT drained: leaving and withdrawing need ${tel(plan.needWei)} of gas`;
  if (!name.startsWith("bot-")) return `${more} in the wallet`;
  const command = `npm run launch:fund-bots -- --amount ${formatEther(plan.needWei)}${targetArgs === "" ? "" : ` ${targetArgs}`}`;
  return `${more} in the wallet. Send it with: ${command} (it sends that to every bot), then run the drain again`;
}

/** A hand can only move while a server drives it, and a bot's chips in it are not out of reach of that server. */
export function handRefusal(openHands: readonly { table: number; hand: bigint }[]): string | null {
  const [open] = openHands;
  return open === undefined ? null : `table ${open.table} has hand ${open.hand} open: the server is not stopped, or it stopped with the hand unfinished. Start it, which ends or voids the hand, and stop it again. Nothing was sent.`;
}
