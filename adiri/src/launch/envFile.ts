import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { handLedgerAbi } from "@telcoinpoker/shared";
import type { Address, Hex, PublicClient } from "viem";
import { rpcUrlFor } from "../mode.js";
import { addressOf } from "../table/keys.js";
import { loadAdminPass } from "./adminPass.js";
import { botSlots, replacedTables, tableNumbersText } from "./config.js";
import { botKeyName, loadLaunchKey, loadRecordedKey, writeSecretFile } from "./keys.js";
import { isInside, REPO_ROOT, type LaunchTarget } from "./paths.js";
import { assertCurrentRevision, loadRecord, type LaunchRecord } from "./record.js";

/** The faucet key and the house bots' addresses, for the server's file. */
export interface ServerHelpers {
  faucetKey: Hex;
  claimWei?: bigint;
  /** The part of a sponsored claim sent to the wallet. Without it the server's own default holds. */
  toWalletWei?: bigint;
  bots: readonly { tableId: number; value: string }[];
  /** The AdminPass contract, when one is recorded for this launch. */
  adminPass?: Address;
  /** Tables out of service: left out of TABLE_IDS. Their bots are not in `bots` either. */
  closed?: ReadonlySet<number>;
}

/** Pure: `tableId:a,b;tableId:c`, the shape of HOUSE_BOTS (addresses) and HOUSE_BOT_KEYS (keys). */
export function byTable(entries: readonly { tableId: number; value: string }[]): string {
  const tables = [...new Set(entries.map((e) => e.tableId))];
  return tables.map((id) => `${id}:${entries.filter((e) => e.tableId === id).map((e) => e.value).join(",")}`).join(";");
}

/** WebSocket connections the server allows one address when no bot runs (the server's own default). */
const WS_PER_ADDRESS_WITHOUT_BOTS = 20;

/** Pure: the hosted table service's settings that come from the deployment, and the launch config's low-balance mark, so that the server warns where `launch:status` does. */
export function serverSettings(record: LaunchRecord, relayerKey: Hex, relayerLowWei: bigint, helpers: ServerHelpers): Record<string, string> {
  return {
    TELCOIN_NETWORK: record.network,
    // A table is out of service when the config closes it, or once the record holds its replacement.
    TABLE_IDS: record.tables.map((t) => t.id).filter((id) => helpers.closed?.has(id) !== true && !replacedTables(record.tables).has(id)).join(","),
    TABLE_NUMBERS: tableNumbersText(record.tables, helpers.closed),
    HAND_LEDGER_ADDRESS: record.contracts.ledger,
    PLAYER_VAULT_ADDRESS: record.contracts.vault,
    COMPLIANCE_REGISTRY_ADDRESS: record.contracts.registry,
    RELAYER_PRIVATE_KEY: relayerKey,
    TABLE_RPC_URL: rpcUrlFor(record.mode),
    RELAYER_MIN_BALANCE_WEI: relayerLowWei.toString(),
    FAUCET_PRIVATE_KEY: helpers.faucetKey,
    ...(helpers.claimWei === undefined ? {} : { FAUCET_CLAIM_WEI: helpers.claimWei.toString() }),
    ...(helpers.toWalletWei === undefined ? {} : { FAUCET_TO_WALLET_WEI: helpers.toWalletWei.toString() }),
    ...(helpers.bots.length === 0 ? {} : { HOUSE_BOTS: byTable(helpers.bots) }),
    // The bots of one process connect from one address: without this they would use up what that address is allowed.
    ...(helpers.bots.length === 0 ? {} : { WS_MAX_CONNECTIONS_PER_IP: String(WS_PER_ADDRESS_WITHOUT_BOTS + helpers.bots.length) }),
    ...(helpers.adminPass === undefined ? {} : { ADMIN_PASS_ADDRESS: helpers.adminPass }),
  };
}

const SERVER_HEADER = [
  "# TelcoinPoker table service. Holds the relayer's and the faucet's private keys: never commit, copy or log this file.",
  "# The host's own settings (database, origins, proxies, PUBLIC_WS_URL) are not here: see infra/.env.example.",
];
const BOTS_HEADER = ["# TelcoinPoker house bots. Holds the bots' private keys: never commit, copy or log this file."];

/** Pure: the text of the env file. */
export function envFileText(settings: Readonly<Record<string, string>>, header: readonly string[] = SERVER_HEADER): string {
  return [
    ...header,
    ...Object.entries(settings).map(([name, value]) => `${name}=${value}`),
    "",
  ].join("\n");
}

/** Pure: the settings of an env file written by envFileText. */
export function parseEnvFile(text: string): Record<string, string> {
  return Object.fromEntries(text.split(/\r?\n/).filter((l) => l !== "" && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}


/** Refuses a place for a file of keys that git could pick up, or that would lose a file. */
function assertSecretOut(out: string): void {
  if (isInside(out, REPO_ROOT)) throw new Error(`refusing to write private keys inside the repo: ${out}`);
  if (existsSync(out)) throw new Error(`refusing to overwrite ${out}`);
  if (!existsSync(dirname(out))) throw new Error(`the folder of ${out} does not exist`);
}

/** Pure: an origin as the server compares it: https, or http on this machine, with no path. */
function originOf(flag: string, text: string | undefined): string {
  const url = text !== undefined && URL.canParse(text) ? new URL(text) : null;
  const local = url?.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (url === null || url.origin !== text || (url.protocol !== "https:" && !local)) throw new Error(`--bots-out needs ${flag}, an origin such as https://example.com with no path`);
  return url.origin;
}

/** The slots are numbered over every table first, so that closing one moves no other bot to another key. */
const botKeys = (target: LaunchTarget, record: LaunchRecord, closed: ReadonlySet<number>): { tableId: number; key: Hex }[] =>
  botSlots(record.tables).filter((slot) => !closed.has(slot.tableId)).map(({ tableId, bot }) => ({ tableId, key: loadLaunchKey(target.keyDir, botKeyName(bot)) }));

const writtenLines = (out: string, what: string, settings: Readonly<Record<string, string>>, ownerOnly: boolean, last: string): string[] => [
  `${what} env file written: ${out}`,
  `It sets ${Object.keys(settings).join(", ")}. The private keys are in the file and are not shown here.`,
  ...(ownerOnly ? [] : ["WARNING: the file could not be limited to the current user; limit it by hand."]),
  last,
];

/** Writes the server's env file outside the repo. Never overwrites. Returns the lines to print, which never hold a key. */
export function writeServerEnv(target: LaunchTarget, out: string, relayerLowWei: bigint, claimWei?: bigint, toWalletWei?: bigint, closed: ReadonlySet<number> = new Set()): string[] {
  // The server does not start with such a value.
  if (toWalletWei !== undefined && claimWei !== undefined && toWalletWei >= claimWei) {
    throw new Error(`the part sent to the wallet (${toWalletWei} wei) must be below the claim amount (${claimWei} wei)`);
  }
  assertSecretOut(out);
  const record = loadRecord(target);
  assertCurrentRevision(record);
  const adminPass = loadAdminPass(target);
  const helpers: ServerHelpers = {
    ...(adminPass === null ? {} : { adminPass: adminPass.address }),
    faucetKey: loadLaunchKey(target.keyDir, "faucet"),
    ...(claimWei === undefined ? {} : { claimWei }),
    ...(toWalletWei === undefined ? {} : { toWalletWei }),
    bots: botKeys(target, record, closed).map(({ tableId, key }) => ({ tableId, value: addressOf(key) })),
    closed,
  };
  const settings = serverSettings(record, loadRecordedKey(target.keyDir, "relayer", record.roles.relayer), relayerLowWei, helpers);
  const { ownerOnly } = writeSecretFile(out, envFileText(settings));
  return writtenLines(out, "Server", settings, ownerOnly, "The host's own settings (database, origins, proxies, PUBLIC_WS_URL) are not in it: see infra/.env.example. Delete this file once the server has the values.");
}

export interface PublicOrigins {
  apiOrigin?: string;
  webOrigin?: string;
}

/** Pure: everything the bot process needs, and nothing of the server's: no relayer or faucet key, no database value. */
export function botsSettings(record: LaunchRecord, keys: readonly { tableId: number; key: Hex }[], origins: PublicOrigins): Record<string, string> {
  if (keys.length === 0) throw new Error("no table of this deployment has house bots (npm run launch:add-tables adds the config's tables)");
  return {
    TELCOIN_NETWORK: record.network,
    HAND_LEDGER_ADDRESS: record.contracts.ledger,
    PLAYER_VAULT_ADDRESS: record.contracts.vault,
    TABLE_RPC_URL: rpcUrlFor(record.mode),
    BOT_API_ORIGIN: originOf("--api-origin", origins.apiOrigin),
    BOT_WEB_ORIGIN: originOf("--web-origin", origins.webOrigin),
    HOUSE_BOT_KEYS: byTable(keys.map(({ tableId, key }) => ({ tableId, value: key }))),
  };
}

export interface EnvOutputs extends PublicOrigins {
  out?: string;
  botsOut?: string;
}

/** A line for every replaced table of the record that the chain shows in use. */
async function replacedInUse(record: LaunchRecord, client: PublicClient): Promise<string[]> {
  const lines: string[] = [];
  for (const { id, config } of record.tables) {
    const replacement = record.tables.find((t) => t.config.replaces === id)?.id;
    if (replacement === undefined) continue;
    const read = (functionName: "openHandOf" | "seatOf", args: readonly number[]): Promise<unknown> =>
      client.readContract({ address: record.contracts.ledger, abi: handLedgerAbi, functionName, args } as never);
    const hand = (await read("openHandOf", [id])) as bigint;
    const seats = (await Promise.all(Array.from({ length: config.maxSeats }, (_, seat) => read("seatOf", [id, seat])))) as (readonly [Address, bigint, boolean])[];
    const taken = seats.filter(([owner]) => !/^0x0{40}$/i.test(owner)).length;
    const found = [...(hand === 0n ? [] : [`hand ${hand} is open`]), ...(taken === 0 ? [] : [`${taken} seat(s) taken`])];
    if (found.length > 0) lines.push(`table ${id} (replaced by ${replacement}): ${found.join(", ")}`);
  }
  return lines;
}

/**
 * writeEnvFiles, after a look at the chain: the new settings leave a replaced table out, and the server ends no hand and
 * removes nobody at a table it does not serve. `replacedChecked` is the operator's word that this is meant.
 */
export async function writeEnvFilesChecked(
  target: LaunchTarget,
  outputs: EnvOutputs,
  relayerLowWei: bigint,
  claimWei: bigint | undefined,
  toWalletWei: bigint | undefined,
  closed: ReadonlySet<number>,
  replacedChecked: boolean,
  client: PublicClient,
): Promise<string[]> {
  const inUse = replacedChecked ? [] : await replacedInUse(loadRecord(target), client);
  if (inUse.length > 0) {
    throw new Error(`the new settings leave out a table that is still in use: ${inUse.join("; ")}. Empty it while the server still serves it, or give --replaced-checked to write all the same. Nothing was written.`);
  }
  return writeEnvFiles(target, outputs, relayerLowWei, claimWei, toWalletWei, closed);
}

/** The server's file, the bots' file or both. Everything is checked before the first one is written. */
export function writeEnvFiles(target: LaunchTarget, outputs: EnvOutputs, relayerLowWei: bigint, claimWei?: bigint, toWalletWei?: bigint, closed: ReadonlySet<number> = new Set()): string[] {
  const { out, botsOut } = outputs;
  if (out === undefined && botsOut === undefined) throw new Error("--out or --bots-out is needed");
  if (out !== undefined && botsOut !== undefined && resolve(out) === resolve(botsOut)) throw new Error("--out and --bots-out must be two different files");
  if (out !== undefined) assertSecretOut(out);
  let bots: Record<string, string> | undefined;
  if (botsOut !== undefined) {
    assertSecretOut(botsOut);
    const record = loadRecord(target);
    assertCurrentRevision(record);
    bots = botsSettings(record, botKeys(target, record, closed), outputs);
  }
  const lines = out === undefined ? [] : writeServerEnv(target, out, relayerLowWei, claimWei, toWalletWei, closed);
  if (botsOut === undefined || bots === undefined) return lines;
  const { ownerOnly } = writeSecretFile(botsOut, envFileText(bots, BOTS_HEADER));
  return [...lines, ...writtenLines(botsOut, "House-bot", bots, ownerOnly, "Keep it with the bot process only.")];
}
