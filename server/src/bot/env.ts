// The bot process's env (infra/bots.env.example). No value is ever put in an error message: any of them could be a key
// pasted into the wrong line.
import { ADIRI_PRESET_ENV, loadTelcoinNetwork, type TelcoinNetwork } from "@telcoinpoker/shared";
import { isAddress, isHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { IDLE_LEAVE_MS } from "./rules";

export class BotEnvError extends Error {
  constructor(key: string, problem: string) {
    super(`Invalid config key ${key}: ${problem}`);
    this.name = "BotEnvError";
  }
}

export interface BotSpec {
  table: number;
  /** The bot's own wallet key. */
  key: Hex;
}

export interface BotEnv {
  bots: BotSpec[];
  network: TelcoinNetwork;
  handLedger: Address;
  playerVault: Address;
  rpcUrl: string;
  /** Where the API and the game channel are reached. */
  apiOrigin: string;
  /** The site's origin: sent as Origin and expected in the sign-in message. */
  webOrigin: string;
  /** How long a bot stays at a table without a visitor. */
  idleLeaveMs: number;
}

type Env = Record<string, string | undefined>;

function required(env: Env, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new BotEnvError(key, "is required");
  return value;
}

function usable(key: string): boolean {
  if (!isHex(key) || key.length !== 66) return false;
  try {
    privateKeyToAccount(key);
    return true;
  } catch {
    return false;
  }
}

/** `tableId:0xkey,0xkey;tableId:0xkey`. Entries are named by their position only. */
function botList(env: Env): BotSpec[] {
  const name = "HOUSE_BOT_KEYS";
  const seen = new Set<string>();
  const entries = required(env, name).split(";").map((v) => v.trim()).filter(Boolean);
  const bots = entries.flatMap((entry, i) => {
    const [id = "", list, ...rest] = entry.split(":");
    const table = /^[1-9][0-9]{0,8}$/.test(id.trim()) ? Number(id.trim()) : null;
    if (table === null || list === undefined || rest.length > 0) throw new BotEnvError(name, `entry ${i + 1} must be tableId:0xkey,0xkey`);
    return list.split(",").map((raw, k) => {
      const key = raw.trim();
      if (!usable(key)) throw new BotEnvError(name, `key ${k + 1} of entry ${i + 1} is not a private key (0x and 64 hex digits)`);
      if (seen.has(key.toLowerCase())) throw new BotEnvError(name, `key ${k + 1} of entry ${i + 1} is listed twice`);
      seen.add(key.toLowerCase());
      return { table, key: key as Hex };
    });
  });
  if (bots.length === 0) throw new BotEnvError(name, "lists no bot");
  return bots;
}

function origin(env: Env, key: string): string {
  const value = required(env, key);
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url === null || !/^https?:$/.test(url.protocol) || url.origin !== value.replace(/\/$/, "")) {
    throw new BotEnvError(key, "must be a bare http(s) origin");
  }
  return url.origin;
}

function address(env: Env, key: string): Address {
  const value = required(env, key);
  if (!isAddress(value, { strict: false })) throw new BotEnvError(key, "is not a valid EVM address");
  return value as Address;
}

/** Optional BOT_IDLE_LEAVE_SECONDS; a test run shortens it. */
function idleLeave(env: Env): number {
  const key = "BOT_IDLE_LEAVE_SECONDS";
  const value = env[key]?.trim();
  if (!value) return IDLE_LEAVE_MS;
  if (!/^[1-9][0-9]{0,3}$/.test(value)) throw new BotEnvError(key, "must be a whole number of seconds from 1 to 9999");
  return Number(value) * 1_000;
}

/** The contracts are not audited, so a bot plays with test TEL only. */
function testnet(env: Env): TelcoinNetwork {
  const key = "TELCOIN_NETWORK";
  required(env, key);
  let network: TelcoinNetwork;
  try {
    network = loadTelcoinNetwork(env);
  } catch {
    throw new BotEnvError(key, "does not give a usable network; use adiri");
  }
  if (network.chainId !== Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID)) throw new BotEnvError(key, "house bots run on the Adiri testnet only");
  return network;
}

export function parseBotEnv(env: Env): BotEnv {
  const network = testnet(env);
  const override = env.TABLE_RPC_URL?.trim();
  if (override && !/^https?:\/\/\S+$/.test(override)) throw new BotEnvError("TABLE_RPC_URL", "must be an http(s) URL");
  return {
    bots: botList(env),
    network,
    handLedger: address(env, "HAND_LEDGER_ADDRESS"),
    playerVault: address(env, "PLAYER_VAULT_ADDRESS"),
    rpcUrl: override || (network.rpcUrls[0] as string),
    apiOrigin: origin(env, "BOT_API_ORIGIN"),
    webOrigin: origin(env, "BOT_WEB_ORIGIN"),
    idleLeaveMs: idleLeave(env),
  };
}
