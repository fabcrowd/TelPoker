// The newcomer run's pure checks: each takes what was read and returns the problems (none: an empty list).
import { ADIRI_PRESET_ENV, displayUnitFor, formatUnitAmount, TOURNAMENT_TABLES, type TelcoinNetwork } from "@telcoinpoker/shared";
import { numberToHex } from "viem";
import { replacedTables, type LaunchConfig } from "../../../launch/config.js";
import type { Mode } from "../../../mode.js";

const UNIT = displayUnitFor(Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID));

/** An amount as the lobby and the steps write it ("50,000"), with thousands separators. */
export const shown = (wei: bigint): string => formatUnitAmount(wei, UNIT);

/** An amount as the lobby's money panel names it in full ("0 chips"), the title of each of its figures. */
export const exactShown = (wei: bigint): string => `${formatUnitAmount(wei, UNIT, { exact: true })} ${wei === UNIT.weiPerUnit ? UNIT.name : UNIT.namePlural}`;

const same =(a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The parameters a wallet got with `wallet_addEthereumChain` against the Adiri preset. */
export function walletAddProblems(params: unknown, network: TelcoinNetwork): string[] {
  const got = (params ?? {}) as Record<string, unknown>;
  const wanted: Record<string, unknown> = {
    chainId: numberToHex(network.chainId),
    chainName: network.chainName,
    nativeCurrency: network.nativeCurrency,
    rpcUrls: [...network.rpcUrls],
    blockExplorerUrls: network.blockExplorerUrls === undefined ? undefined : [...network.blockExplorerUrls],
  };
  const problems = Object.entries(wanted)
    .filter(([key, value]) => !same(got[key], value))
    .map(([key, value]) => `${key}: the wallet got ${JSON.stringify(got[key])}, the preset has ${JSON.stringify(value)}`);
  if (network.nativeCurrency.decimals !== 18) problems.push(`the preset's native currency has ${network.nativeCurrency.decimals} decimals, expected 18`);
  return problems;
}

export interface TableFigures {
  id: number;
  smallBlind: bigint;
  bigBlind: bigint;
  minBuyIn: bigint;
  maxBuyIn: bigint;
  maxSeats: number;
  /** The house bots the table has: 0 at a table for players only. */
  houseBots: number;
  /** The bots that sit when a person does; votes add and remove the rest. */
  startBots: number;
}

export interface RowText {
  name: string;
  blinds: string;
  buyIn: string;
  seats?: string;
  /** The row's tags, of `ROW_TAGS`; absent when the site is not asked for them. */
  tags?: readonly string[];
}

/** The lobby's tag on every row, with these exact words. */
export const ROW_TAGS = { bots: "Bots", playersOnly: "Players only" } as const;

/** The bots that sit with a lone person at a table that has `houseBots` of them. */
const START_BOTS = 2;
export const startBotsOf = (houseBots: number): number => Math.min(START_BOTS, houseBots);

type Seating = Pick<TableFigures, "id" | "maxSeats" | "houseBots">;

/** The cash tables of the launch config that are in service: not closed, not replaced and no tournament table. The id is the place in the config. */
export function cashTables(config: Pick<LaunchConfig, "tables">): Seating[] {
  const replaced = replacedTables(config.tables.map((t, i) => ({ id: i + 1, config: t })));
  return config.tables.flatMap((t, i) => (t.closed === true || replaced.has(i + 1) || t.kind === "tournament" ? [] : [{ id: i + 1, maxSeats: t.maxSeats, houseBots: t.houseBots ?? 0 }]));
}

/** The lobby rows the walk counts: a tournament table's row is not one of them, whether or not the lobby shows it. */
export const LOBBY_ROWS = `[data-testid^="lobby-row-"]${TOURNAMENT_TABLES.map((id) => `:not([data-testid="lobby-row-${id}"])`).join("")}`;

/** The run's tables against the ones it needs: the same ids, their seats, and bots where they are wanted. */
export function lineupProblems(tables: readonly Seating[], wanted: readonly Seating[]): string[] {
  const problems = wanted.filter((w) => !tables.some((t) => t.id === w.id)).map((w) => `table ${w.id} is missing`);
  for (const t of [...tables].sort((a, b) => a.id - b.id)) {
    const at = `table ${t.id}`;
    const want = wanted.find((w) => w.id === t.id);
    if (want === undefined) {
      problems.push(`${at}: not a cash table in service`);
      continue;
    }
    if (t.maxSeats !== want.maxSeats) problems.push(`${at}: ${t.maxSeats} seats, expected ${want.maxSeats}`);
    if (want.houseBots > 0 && t.houseBots === 0) problems.push(`${at}: has no bots, expected a table with bots`);
    if (want.houseBots === 0 && t.houseBots > 0) problems.push(`${at}: has bots, expected a table for players only`);
  }
  return problems;
}

const botText = (bots: number): string => `${bots} ${bots === 1 ? "bot joins" : "bots join"} when you sit`;

/** One lobby row: the figures that follow from the wei values, and a bot label on a table with bots only. */
export function lobbyRowProblems(table: TableFigures, row: RowText): string[] {
  const problems: string[] = [];
  const at = `table ${table.id}`;
  const blinds = `${shown(table.smallBlind)} / ${shown(table.bigBlind)}`;
  const buyIn = `${shown(table.minBuyIn)} – ${shown(table.maxBuyIn)}`;
  if (!row.blinds.includes(blinds)) problems.push(`${at}: blinds read "${row.blinds}", expected ${blinds}`);
  if (!row.buyIn.includes(buyIn)) problems.push(`${at}: buy-in reads "${row.buyIn}", expected ${buyIn}`);
  if (table.startBots > 0 && !row.name.includes(botText(table.startBots))) problems.push(`${at}: "${row.name}" lacks "${botText(table.startBots)}"`);
  if (table.houseBots === 0 && /\bbots?\b/i.test(row.name)) problems.push(`${at}: "${row.name}" speaks of bots, the table has none`);
  if (row.seats !== undefined && !row.seats.includes(`/${table.maxSeats}`)) problems.push(`${at}: seats read "${row.seats}", expected ${table.maxSeats} seats`);
  const tag = table.houseBots > 0 ? ROW_TAGS.bots : ROW_TAGS.playersOnly;
  if (row.tags !== undefined && row.tags.join() !== tag) problems.push(`${at}: the row is tagged [${row.tags.join(", ")}], expected "${tag}"`);
  return problems;
}

/** What the page and the server's refusal both say first when this network has used its claims of the day. */
export const CAP_REFUSAL = "Too many claims from your network today.";

/** The button of the one-signature claim, the site's other claim button, and either of them. */
export const DIRECT_BUTTON = "Get free chips";
export const CLAIM_BUTTON = /^(Claim |Get free chips$)/;
/** What the test-TEL step says once the one-signature claim has arrived. */
export const PAID_INTO_LOBBY = "Your chips are in your lobby balance.";

export interface DirectClaimReadings {
  claimWei: bigint;
  /** The part of the claim the server sends to the wallet, as it says itself. */
  toWalletWei: bigint;
  /** The claim transaction. */
  value: bigint;
  fee: bigint;
  toIsVault: boolean;
  /** Balances at the block before the claim's and at the claim's block. */
  faucetBefore: bigint;
  faucetAfter: bigint;
  walletBefore: bigint;
  walletAfter: bigint;
  lobbyBefore: bigint;
  lobbyAfter: bigint;
  /** Transactions the newcomer's wallet has ever sent. */
  nonce: number;
}

/** The faucet pays the claim into the vault and its own gas; the newcomer gets the lobby balance and the wallet part, and sends nothing. */
export function directClaimProblems(r: DirectClaimReadings): string[] {
  const problems: string[] = [];
  if (r.value !== r.claimWei) problems.push(`the claim transaction sends ${r.value} wei, expected ${r.claimWei}`);
  if (!r.toIsVault) problems.push("the claim transaction does not go to the vault");
  const fell = r.faucetBefore - r.faucetAfter;
  if (fell !== r.claimWei + r.fee) problems.push(`the faucet fell by ${fell} wei, expected the claim ${r.claimWei} plus its gas ${r.fee}`);
  const toWallet = r.walletAfter - r.walletBefore;
  if (toWallet !== r.toWalletWei) problems.push(`the newcomer's wallet rose by ${toWallet} wei, expected ${r.toWalletWei}`);
  const toLobby = r.lobbyAfter - r.lobbyBefore;
  if (toLobby !== r.claimWei - r.toWalletWei) problems.push(`the newcomer's lobby balance rose by ${toLobby} wei, expected ${r.claimWei - r.toWalletWei}`);
  if (r.nonce !== 0) problems.push(`the newcomer's wallet has sent ${r.nonce} transaction(s), expected none`);
  return problems;
}

/** What the test-TEL step says after Claim was pressed. Only a running site may refuse for the day's cap: a fork is its own site. */
export function claimOutcome(mode: Mode, text: string, amount: string): "sent" | "cap" | "other" {
  if (text.includes(`Sent ${amount} chips`) || text.includes(PAID_INTO_LOBBY)) return "sent";
  return mode === "real" && text.includes(CAP_REFUSAL) ? "cap" : "other";
}

export interface ClaimReadings {
  claimWei: bigint;
  /** The claim transaction. */
  value: bigint;
  fee: bigint;
  toIsNewcomer: boolean;
  /** Balances at the block before the claim's and at the claim's block. */
  faucetBefore: bigint;
  faucetAfter: bigint;
  newcomerBefore: bigint;
  newcomerAfter: bigint;
}

/** The faucet pays the claim and its own gas; the newcomer gets exactly the claim. */
export function claimProblems(r: ClaimReadings): string[] {
  const problems: string[] = [];
  if (r.value !== r.claimWei) problems.push(`the claim transaction sends ${r.value} wei, expected ${r.claimWei}`);
  if (!r.toIsNewcomer) problems.push("the claim transaction does not go to the newcomer");
  const fell = r.faucetBefore - r.faucetAfter;
  if (fell !== r.claimWei + r.fee) problems.push(`the faucet fell by ${fell} wei, expected the claim ${r.claimWei} plus its gas ${r.fee}`);
  const rose = r.newcomerAfter - r.newcomerBefore;
  if (rose !== r.claimWei) problems.push(`the newcomer rose by ${rose} wei, expected ${r.claimWei}`);
  return problems;
}

export interface SeatLog {
  name: string;
  args: Readonly<Record<string, unknown>>;
}

/** What the hands gave or took: every stack paid out of a seat less every buy-in of this owner (hand fees included). */
export function netOfSeats(logs: readonly SeatLog[], owner: string): bigint {
  return logs.reduce((net, log) => {
    if (String(log.args.owner).toLowerCase() !== owner.toLowerCase()) return net;
    if (log.name === "SeatPaid") return net + (log.args.amount as bigint);
    return log.name === "BoughtIn" ? net - (log.args.amount as bigint) : net;
  }, 0n);
}

export interface CashOutReadings {
  claimWei: bigint;
  /** Gas of every transaction the newcomer's wallet sent. */
  gasPaid: bigint;
  /** `netOfSeats` over all tables. */
  net: bigint;
  lobbyWei: bigint;
  walletWei: bigint;
  /** Transactions the wallet sent, and its nonce on the chain: they differ when something else spent from it. */
  sent: number;
  nonce: number;
}

/** After the withdrawal: nothing is left in the vault and the wallet holds claim - gas + the hands' net, to the wei. */
export function cashOutProblems(r: CashOutReadings): string[] {
  const problems: string[] = [];
  if (r.lobbyWei !== 0n) problems.push(`PlayerVault still holds ${r.lobbyWei} wei for the newcomer`);
  const want = r.claimWei - r.gasPaid + r.net;
  if (r.walletWei !== want) problems.push(`the wallet holds ${r.walletWei} wei, expected claim ${r.claimWei} - gas ${r.gasPaid} + net ${r.net} = ${want}`);
  if (r.sent !== r.nonce) problems.push(`the wallet's nonce is ${r.nonce}, but the run saw ${r.sent} transactions of it`);
  return problems;
}
