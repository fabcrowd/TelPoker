import { isIP } from "node:net";
import { ADIRI_PRESET_ENV, loadTelcoinConfig, loadTelcoinNetwork, TOURNAMENT_TABLES, type TelcoinConfig } from "@telcoinpoker/shared";
import { isAddress, isHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";
import { DEFAULT_LOOP_OPTIONS, type LoopOptions } from "./table/types";
import { DEFAULT_RECEIPT_POLL_MS } from "./table/viemTransport";

export class ServerConfigError extends Error {
  constructor(
    message: string,
    readonly key: string,
  ) {
    super(message);
    this.name = "ServerConfigError";
  }
}

export interface ServerConfig {
  nodeEnv: string;
  databaseUrl: string;
  /** Exact origin, no trailing slash, e.g. http://localhost:3000. */
  webOrigin: string;
  host: string;
  port: number;
  /** Peers whose x-forwarded-for the server believes (IPs or CIDRs). Passed to Fastify trustProxy as a fixed list. */
  trustedProxies: string[];
  /** Domain attribute of the session cookie; null keeps the cookie on the API's own host. */
  cookieDomain: string | null;
  /** Lets the web server name its visitor's address (http/clientAddress.ts). Never logged. */
  ssrSharedSecret: string | null;
  ws: { maxConnections: number; maxConnectionsPerIp: number };
  telcoin: TelcoinConfig;
  /** Null unless the table service is configured (see table/ in server/.env.example). */
  table: TableEnvConfig | null;
  /** Null unless FAUCET_PRIVATE_KEY is set (testnet only). */
  faucet: FaucetEnvConfig | null;
  /** Lower-case addresses that may take chat messages down. Empty: nobody can. */
  chatModerators: ReadonlySet<string>;
}

export interface FaucetEnvConfig {
  /** The faucet's own key. Read from env only; never logged or returned. */
  key: Hex;
  claimWei: bigint;
  /** The part of a claim paid into the lobby balance that goes to the wallet instead, when the amount owed is above it. */
  toWalletWei: bigint;
  /** All accounts together per UTC day. */
  dailyClaims: number;
  /** Per client address (IPv6: per /64) per UTC day. */
  ipDailyClaims: number;
  rpcUrl: string;
  receiptTimeoutMs: number;
}

export interface TableEnvConfig {
  tableIds: number[];
  handLedger: Address;
  playerVault: Address;
  complianceRegistry: Address;
  /** The relayer's private key. Read from env only; never logged or returned. */
  relayerKey: Hex;
  /** Optional local RPC override (anvil); else the network preset's first RPC URL. */
  rpcUrl: string;
  feeCeilingWei: bigint;
  /** Under this the relayer counts as low: a warning and a flag in /readyz. */
  relayerMinBalanceWei: bigint;
  receiptTimeoutMs: number;
  /** How often a pending receipt is polled, in milliseconds. */
  pollMs: number;
  loop: LoopOptions;
  /** Absolute ws(s) URL shown to clients; derived from the request host when unset. */
  publicWsUrl: string | null;
  /** Per table id, the lower-case addresses of its house bots. A label for the views and nothing else. */
  houseBots: ReadonlyMap<number, ReadonlySet<string>>;
  /** Table id to the number people know it by, for replacement tables only. Everything technical keeps the id. */
  tableNumbers: ReadonlyMap<number, number>;
  /** The AdminPass contract whose holders are hosts at the tables (table/host.ts). Absent: there is no host. */
  adminPass?: Address;
}

const DEFAULT_PORT = 4000;
const DEFAULT_HOST = "127.0.0.1";
const LOOPBACK_PROXIES: readonly string[] = ["127.0.0.1", "::1"];
const MAX_PREFIX_V4 = 32;
const MAX_PREFIX_V6 = 128;

/** Splits a comma-separated list; null when any entry is not an IP address or a CIDR. */
function parseProxyList(raw: string): string[] | null {
  const entries = raw.split(",").map((entry) => entry.trim());
  for (const entry of entries) {
    const [ip = "", prefix, ...rest] = entry.split("/");
    const family = isIP(ip);
    if (family === 0 || rest.length > 0) return null;
    const maxPrefix = family === 4 ? MAX_PREFIX_V4 : MAX_PREFIX_V6;
    if (prefix !== undefined && !(/^\d{1,3}$/.test(prefix) && Number(prefix) <= maxPrefix)) return null;
  }
  return entries;
}

/** A bare origin: scheme, host and optional port only. A trailing slash is the one allowed extra. */
function isBareOrigin(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return /^https?:$/.test(url.protocol) && url.origin === value.replace(/\/$/, "");
}

const envSchema = z.object({
  NODE_ENV: z.string().default("development"),
  DATABASE_URL: z
    .string()
    .refine((v) => /^(postgres(ql)?:\/\/|pglite:.+)/.test(v), {
      message: "must start with postgres://, postgresql:// or pglite:memory / pglite:<dir>",
    }),
  WEB_ORIGIN: z
    .string()
    .refine(isBareOrigin, { message: "must be a bare http(s) origin: no path, query, hash or credentials" }),
  TRUSTED_PROXIES: z
    .string()
    .optional()
    .refine((v) => v === undefined || v.trim() === "" || parseProxyList(v) !== null, {
      message: "must be a comma-separated list of IP addresses or CIDRs",
    }),
  PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_PORT),
  HOST: z.string().min(1).default(DEFAULT_HOST),
});

const TABLE_REQUIRED = ["TABLE_IDS", "HAND_LEDGER_ADDRESS", "PLAYER_VAULT_ADDRESS", "COMPLIANCE_REGISTRY_ADDRESS", "RELAYER_PRIVATE_KEY"] as const;
const DEFAULT_FEE_CEILING_WEI = 1_000_000_000n;
/**
 * 0.001 TEL. A long hand (open, start, 2 blinds, 3 streets, 12 acts, settle) has gas limits of 10.9M together. 300 hands at
 * Adiri's measured base fee (7 wei) and the relayer's highest bid for it (2 x 7 + 1000 wei) need 3.3e12 wei; this default
 * covers them up to a bid of about 300,000 wei per gas.
 */
const DEFAULT_RELAYER_MIN_BALANCE_WEI = 1_000_000_000_000_000n;
const DEFAULT_WS_MAX_CONNECTIONS = 2_000;
const DEFAULT_WS_MAX_CONNECTIONS_PER_IP = 20;
const DEFAULT_RECEIPT_TIMEOUT_SECONDS = 600;
const MS_PER_SECOND = 1000;
/** Faster than this only loads the RPC: a block takes about 2 s. */
const MIN_POLL_MS = 100;
const DEFAULT_FAUCET_CLAIM_WEI = 5_000_000_000_000_000n;
const DEFAULT_FAUCET_TO_WALLET_WEI = 10_000_000_000_000_000n;
const DEFAULT_FAUCET_DAILY_CLAIMS = 100;
const DEFAULT_FAUCET_IP_DAILY_CLAIMS = 3;
/** A visitor's request waits this long; far shorter than the relayer's limit. */
const DEFAULT_FAUCET_RECEIPT_TIMEOUT_SECONDS = 120;

function tableError(message: string, key: string): ServerConfigError {
  return new ServerConfigError(`Invalid config key ${key}: ${message}`, key);
}

function seconds(env: Record<string, string | undefined>, key: string, fallbackMs: number): number {
  const raw = env[key]?.trim();
  if (!raw) return fallbackMs;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw tableError("must be a positive number of seconds", key);
  return Math.round(value * MS_PER_SECOND);
}

/** setTimeout overflows above about 24.8 days and then fires at once; a gap this long is a typo anyway. */
export const MAX_HAND_GAP_SECONDS = 60;

function handGapMs(env: Record<string, string | undefined>, key: string, fallbackMs: number): number {
  const ms = seconds(env, key, fallbackMs);
  if (ms > MAX_HAND_GAP_SECONDS * MS_PER_SECOND) throw tableError(`must be at most ${MAX_HAND_GAP_SECONDS} seconds`, key);
  return ms;
}

function pollMs(env: Record<string, string | undefined>, key: string, fallbackMs: number): number {
  const ms = seconds(env, key, fallbackMs);
  if (ms < MIN_POLL_MS) throw tableError(`must be at least ${MIN_POLL_MS / MS_PER_SECOND} seconds`, key);
  return ms;
}

/** `tableId:address,address;tableId:address`. Every table must be served and every address listed once. */
function houseBots(env: Record<string, string | undefined>, tableIds: readonly number[]): Map<number, Set<string>> {
  const bad = (message: string): ServerConfigError => tableError(message, "HOUSE_BOTS");
  const bots = new Map<number, Set<string>>();
  const seen = new Set<string>();
  for (const entry of (env.HOUSE_BOTS ?? "").split(";").map((v) => v.trim()).filter(Boolean)) {
    const [id = "", list, ...rest] = entry.split(":");
    const table = Number(id.trim());
    if (list === undefined || rest.length > 0) throw bad("must be tableId:address,address entries separated by semicolons");
    if (!tableIds.includes(table)) throw bad(`table ${id.trim()} is not in TABLE_IDS`);
    if (bots.has(table)) throw bad(`table ${table} is listed twice`);
    const addresses = list.split(",").map((raw) => {
      const value = raw.trim();
      if (!isAddress(value)) throw bad(`table ${table} has an entry that is not an EVM address with a valid checksum`);
      const lowered = value.toLowerCase();
      if (seen.has(lowered)) throw bad(`${value} is listed twice`);
      seen.add(lowered);
      return lowered;
    });
    bots.set(table, new Set(addresses));
  }
  return bots;
}

/** `tableId:number,tableId:number`, empty when nothing is replaced. */
function tableNumbers(env: Record<string, string | undefined>, tableIds: readonly number[]): Map<number, number> {
  const bad = (message: string): ServerConfigError => tableError(message, "TABLE_NUMBERS");
  const numbers = new Map<number, number>();
  for (const entry of (env.TABLE_NUMBERS ?? "").split(",").map((v) => v.trim()).filter(Boolean)) {
    const match = /^([1-9][0-9]{0,8}):([1-9][0-9]{0,8})$/.exec(entry);
    if (match === null) throw bad("must be comma-separated tableId:number entries, both from 1");
    const [table, number] = [Number(match[1]), Number(match[2])];
    if (!tableIds.includes(table)) throw bad(`table ${table} is not in TABLE_IDS`);
    if (numbers.has(table)) throw bad(`table ${table} is listed twice`);
    if ([...numbers.values()].includes(number)) throw bad(`number ${number} is given twice`);
    if (number !== table && tableIds.includes(number)) throw bad(`number ${number} is the id of another table in service`);
    if (number !== table && (TOURNAMENT_TABLES.includes(table) || TOURNAMENT_TABLES.includes(number))) {
      throw bad(`tournament tables ${TOURNAMENT_TABLES.join(" and ")} keep their numbers, and no other table takes one`);
    }
    numbers.set(table, number);
  }
  return numbers;
}

/** Comma-separated addresses. A mistyped one fails startup, so it never silently leaves the chat without a moderator. */
function chatModerators(env: Record<string, string | undefined>): Set<string> {
  const entries = (env.CHAT_MODERATORS ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  if (entries.some((v) => !isAddress(v))) throw tableError("has an entry that is not an EVM address with a valid checksum", "CHAT_MODERATORS");
  return new Set(entries.map((v) => v.toLowerCase()));
}

function address(env: Record<string, string | undefined>, key: string): Address {
  const raw = env[key]?.trim() ?? "";
  if (!isAddress(raw, { strict: false })) throw tableError("not a valid EVM address", key);
  return raw as Address;
}

/** The table service is off unless every required key is set; a partial set fails fast naming the first missing key. */
function loadTableEnv(env: Record<string, string | undefined>, network: TelcoinConfig["network"]): TableEnvConfig | null {
  const missing = TABLE_REQUIRED.filter((key) => !env[key]?.trim());
  if (missing.length === TABLE_REQUIRED.length) {
    houseBots(env, []);
    return null;
  }
  if (network.chainId !== Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID)) {
    throw tableError(`the table service is not audited and runs on the Adiri testnet only, not on chain ${network.chainId}`, "TELCOIN_NETWORK");
  }
  if (missing.length > 0) throw tableError("required when any table service key is set", missing[0] as string);
  const ids = (env.TABLE_IDS ?? "").split(",").map((v) => Number(v.trim()));
  if (ids.some((id) => !Number.isInteger(id) || id < 1)) throw tableError("must be comma-separated table ids from 1", "TABLE_IDS");
  const key = (env.RELAYER_PRIVATE_KEY ?? "").trim();
  if (!isHex(key) || key.length !== 66) throw tableError("must be 0x followed by 64 hex digits", "RELAYER_PRIVATE_KEY");
  const ceiling = env.RELAYER_FEE_CEILING_WEI?.trim();
  if (ceiling && !/^[1-9][0-9]{0,30}$/.test(ceiling)) throw tableError("must be a positive integer in wei", "RELAYER_FEE_CEILING_WEI");
  const minBalance = env.RELAYER_MIN_BALANCE_WEI?.trim();
  if (minBalance && !/^[0-9]{1,31}$/.test(minBalance)) throw tableError("must be a whole number of wei", "RELAYER_MIN_BALANCE_WEI");
  const wsUrl = env.PUBLIC_WS_URL?.trim();
  if (wsUrl && !/^wss?:\/\//.test(wsUrl)) throw tableError("must start with ws:// or wss://", "PUBLIC_WS_URL");
  return {
    tableIds: ids,
    handLedger: address(env, "HAND_LEDGER_ADDRESS"),
    playerVault: address(env, "PLAYER_VAULT_ADDRESS"),
    complianceRegistry: address(env, "COMPLIANCE_REGISTRY_ADDRESS"),
    relayerKey: key as Hex,
    rpcUrl: env.TABLE_RPC_URL?.trim() || (network.rpcUrls[0] as string),
    feeCeilingWei: ceiling ? BigInt(ceiling) : DEFAULT_FEE_CEILING_WEI,
    relayerMinBalanceWei: minBalance ? BigInt(minBalance) : DEFAULT_RELAYER_MIN_BALANCE_WEI,
    receiptTimeoutMs: seconds(env, "RELAYER_RECEIPT_TIMEOUT_SECONDS", DEFAULT_RECEIPT_TIMEOUT_SECONDS * MS_PER_SECOND),
    pollMs: pollMs(env, "TABLE_POLL_SECONDS", DEFAULT_RECEIPT_POLL_MS),
    loop: {
      ...DEFAULT_LOOP_OPTIONS,
      seedWaitMs: seconds(env, "TABLE_SEED_WAIT_SECONDS", DEFAULT_LOOP_OPTIONS.seedWaitMs),
      idlePollMs: seconds(env, "TABLE_IDLE_POLL_SECONDS", DEFAULT_LOOP_OPTIONS.idlePollMs),
      handGapMs: handGapMs(env, "TABLE_HAND_GAP_SECONDS", DEFAULT_LOOP_OPTIONS.handGapMs),
    },
    publicWsUrl: wsUrl || null,
    houseBots: houseBots(env, ids),
    tableNumbers: tableNumbers(env, ids),
    ...(env.ADMIN_PASS_ADDRESS?.trim() ? { adminPass: address(env, "ADMIN_PASS_ADDRESS") } : {}),
  };
}

/** The address of a key, or a config error naming `name`; the key never enters a message. */
function keyAddress(key: string, name: string): Address {
  if (!isHex(key) || key.length !== 66) throw tableError("must be 0x followed by 64 hex digits", name);
  try {
    return privateKeyToAccount(key).address;
  } catch {
    throw tableError("is not a usable private key", name);
  }
}

function faucetClaimWei(env: Record<string, string | undefined>): bigint {
  const raw = env.FAUCET_CLAIM_WEI?.trim();
  if (!raw) return DEFAULT_FAUCET_CLAIM_WEI;
  if (!/^[1-9][0-9]{0,30}$/.test(raw)) throw tableError("must be a positive integer in wei", "FAUCET_CLAIM_WEI");
  return BigInt(raw);
}

/** A set value must be below the claim amount. The default may not be: a claim not above it sends the wallet nothing. */
function faucetToWalletWei(env: Record<string, string | undefined>, claimWei: bigint): bigint {
  const raw = env.FAUCET_TO_WALLET_WEI?.trim();
  if (!raw) return DEFAULT_FAUCET_TO_WALLET_WEI;
  if (!/^[0-9]{1,31}$/.test(raw) || BigInt(raw) >= claimWei) {
    throw tableError("must be a whole number of wei below the claim amount", "FAUCET_TO_WALLET_WEI");
  }
  return BigInt(raw);
}

function loadFaucetEnv(env: Record<string, string | undefined>, network: TelcoinConfig["network"], table: TableEnvConfig | null): FaucetEnvConfig | null {
  const key = env.FAUCET_PRIVATE_KEY?.trim();
  if (!key) return null;
  if (network.chainId !== Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID)) {
    throw tableError(`the faucet is for the Adiri testnet only, not for chain ${network.chainId}`, "FAUCET_PRIVATE_KEY");
  }
  const faucet = keyAddress(key, "FAUCET_PRIVATE_KEY");
  if (table !== null && faucet === keyAddress(table.relayerKey, "RELAYER_PRIVATE_KEY")) {
    throw tableError("must not be the relayer's key: the faucet needs a key and nonce line of its own", "FAUCET_PRIVATE_KEY");
  }
  const claimWei = faucetClaimWei(env);
  return {
    key: key as Hex,
    claimWei,
    toWalletWei: faucetToWalletWei(env, claimWei),
    dailyClaims: count(env, "FAUCET_DAILY_CLAIMS", DEFAULT_FAUCET_DAILY_CLAIMS),
    ipDailyClaims: count(env, "FAUCET_IP_DAILY_CLAIMS", DEFAULT_FAUCET_IP_DAILY_CLAIMS),
    rpcUrl: env.TABLE_RPC_URL?.trim() || (network.rpcUrls[0] as string),
    receiptTimeoutMs: seconds(env, "FAUCET_RECEIPT_TIMEOUT_SECONDS", DEFAULT_FAUCET_RECEIPT_TIMEOUT_SECONDS * MS_PER_SECOND),
  };
}

/**
 * Mainnet needs a bridge source chain; Adiri has none, so its chain values come from the network loader alone.
 * The adiri preset is applied by loadTelcoinNetwork; the EID is the preset's.
 */
function loadChain(env: Record<string, string | undefined>): TelcoinConfig {
  if (env.TELCOIN_NETWORK?.trim().toLowerCase() === "adiri") {
    return { network: loadTelcoinNetwork(env), sources: {}, telcoinNetworkEid: Number(ADIRI_PRESET_ENV.TELCOIN_NETWORK_EID) };
  }
  return loadTelcoinConfig(env);
}

/** The web host or a parent of it. A bare top-level name and an IP address are refused: browsers drop such a cookie. */
function loadCookieDomain(env: Record<string, string | undefined>, webOrigin: string): string | null {
  const domain = env.COOKIE_DOMAIN?.trim().toLowerCase();
  if (!domain) return null;
  const host = new URL(webOrigin).hostname;
  const covers = host === domain || host.endsWith(`.${domain}`);
  if (!covers || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || isIP(domain) !== 0) {
    throw tableError("must be WEB_ORIGIN's host or a parent domain of it, for example telcoinpoker.com", "COOKIE_DOMAIN");
  }
  return domain;
}

/** The value itself never enters the message. */
function loadSsrSecret(env: Record<string, string | undefined>): string | null {
  const secret = env.SSR_SHARED_SECRET?.trim();
  if (!secret) return null;
  if (!/^[\x21-\x7e]{32,}$/.test(secret)) throw tableError("must be at least 32 printable characters without spaces", "SSR_SHARED_SECRET");
  return secret;
}

function count(env: Record<string, string | undefined>, key: string, fallback: number): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  if (!/^[1-9][0-9]{0,8}$/.test(raw)) throw tableError("must be a whole number from 1", key);
  return Number(raw);
}

/** Behind a proxy the server cannot derive its public address, and an https page may not open a ws:// channel. */
function checkPublicWsUrl(env: Record<string, string | undefined>, webOrigin: string, tablesOn: boolean): void {
  const url = env.PUBLIC_WS_URL?.trim();
  if (!url && tablesOn) throw tableError("required in production when the table service is on, for example wss://api.example.com/ws", "PUBLIC_WS_URL");
  if (url && webOrigin.startsWith("https:") && !url.startsWith("wss://")) {
    throw tableError("must start with wss:// in production when WEB_ORIGIN is https", "PUBLIC_WS_URL");
  }
}

/** Fails fast, naming the offending key. Chain values come only from shared loadTelcoinConfig. */
export function loadConfig(env: Record<string, string | undefined>): ServerConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const key = String(issue?.path[0] ?? "env");
    throw new ServerConfigError(`Invalid config key ${key}: ${issue?.message ?? "invalid"}`, key);
  }
  const v = parsed.data;
  if (v.NODE_ENV === "production" && v.DATABASE_URL.startsWith("pglite:")) {
    throw new ServerConfigError("Invalid config key DATABASE_URL: pglite is dev/test only and is refused in production", "DATABASE_URL");
  }
  const proxyList = v.TRUSTED_PROXIES?.trim() ? parseProxyList(v.TRUSTED_PROXIES) : null;
  if (v.NODE_ENV === "production" && !proxyList) {
    throw new ServerConfigError(
      "Invalid config key TRUSTED_PROXIES: required in production (comma-separated IPs or CIDRs of the proxies in front of the API)",
      "TRUSTED_PROXIES",
    );
  }
  const telcoin = loadChain(env);
  const webOrigin = new URL(v.WEB_ORIGIN).origin;
  const table = loadTableEnv(env, telcoin.network);
  if (v.NODE_ENV === "production") checkPublicWsUrl(env, webOrigin, table !== null);
  return {
    nodeEnv: v.NODE_ENV,
    trustedProxies: proxyList ?? [...LOOPBACK_PROXIES],
    databaseUrl: v.DATABASE_URL,
    webOrigin,
    cookieDomain: loadCookieDomain(env, webOrigin),
    ssrSharedSecret: loadSsrSecret(env),
    ws: {
      maxConnections: count(env, "WS_MAX_CONNECTIONS", DEFAULT_WS_MAX_CONNECTIONS),
      maxConnectionsPerIp: count(env, "WS_MAX_CONNECTIONS_PER_IP", DEFAULT_WS_MAX_CONNECTIONS_PER_IP),
    },
    host: v.HOST,
    port: v.PORT,
    telcoin,
    table,
    faucet: loadFaucetEnv(env, telcoin.network, table),
    chatModerators: chatModerators(env),
  };
}
