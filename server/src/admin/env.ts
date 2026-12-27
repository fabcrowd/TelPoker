// Settings of the admin dashboard process. Its secrets are the database address, the password and the gift wallet's key. It
// takes no key of the game server.
import { ADIRI_PRESET_ENV, loadTelcoinNetwork, type TelcoinNetwork } from "@telcoinpoker/shared";
import { isAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";
import { parseTableNumbers, type TableNumbers } from "./tables";

export interface AdminEnv {
  /** Already set to read-only transactions. */
  databaseUrl: string;
  /** Where the game server answers /readyz and /api/tables. */
  serverUrl: string;
  host: string;
  port: number;
  /** Empty: any user name is accepted. */
  username: string;
  /** Empty only with a pass contract: the dashboard is then open to pass holders only. */
  password: string;
  /** Null without ADMIN_PASS_ADDRESS: the password is then the only way in. `rpcUrl` may be private and never reaches a page; `network` is the public one. */
  pass: { address: Address; network: TelcoinNetwork; rpcUrl: string; webOrigin: string } | null;
  /** Lower-case addresses of the house bots. A label only. */
  houseBots: ReadonlySet<string>;
  /** TABLE_NUMBERS: the number each replacement table is shown under. Empty without it. */
  tableNumbers: TableNumbers;
  /** Null without PLAYER_VAULT_ADDRESS: balances are then not shown. */
  chain: { network: TelcoinNetwork; rpcUrl: string; vault: Address } | null;
  /** Null without ADMIN_GIFT_KEY: chips can then not be given. */
  gifts: GiftEnv | null;
  /** Null without a usable WEB_ORIGIN: operator actions are then off. `databaseUrl` is like the one above, and may write. */
  actions: { databaseUrl: string; webOrigin: string } | null;
}

export interface GiftEnv {
  /** Never logged or shown. */
  key: Hex;
  /** Like databaseUrl, and may write. */
  databaseUrl: string;
  /** The site's origin: the only page that may send the form. */
  webOrigin: string;
}

const DEFAULT_PORT = 4300;
/** The page is on the internet. app.ts limits wrong tries, which a short password would still not survive. */
const MIN_PASSWORD = 12;

function isKey(value: string): boolean {
  try {
    return /^0x[0-9a-fA-F]{64}$/.test(value) && privateKeyToAccount(value as Hex).address !== undefined;
  } catch {
    return false;
  }
}

const schema = z.object({
  DATABASE_URL: z.string().regex(/^(postgres(ql)?:\/\/|pglite:.+)/),
  ADMIN_SERVER_URL: z.url({ protocol: /^https?$/ }).default("http://127.0.0.1:4000"),
  ADMIN_HOST: z.string().min(1).default("127.0.0.1"),
  ADMIN_PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_PORT),
  ADMIN_USERNAME: z.string().trim().regex(/^[^:]*$/).default(""),
  ADMIN_PASSWORD: z.string().refine((v) => v === "" || v.length >= MIN_PASSWORD).default(""),
  ADMIN_PASS_ADDRESS: z.string().trim().refine((v) => v === "" || isAddress(v, { strict: false })).default(""),
  HOUSE_BOTS: z.string().default(""),
  PLAYER_VAULT_ADDRESS: z.string().trim().refine((v) => v === "" || isAddress(v, { strict: false })).default(""),
  ADMIN_GIFT_KEY: z.string().trim().refine((v) => v === "" || isKey(v)).default(""),
});

const rpcOf = (env: Record<string, string | undefined>, network: TelcoinNetwork): string => env.TABLE_RPC_URL?.trim() || (network.rpcUrls[0] as string);

function loadChain(env: Record<string, string | undefined>, vault: Address): NonNullable<AdminEnv["chain"]> {
  const network = loadTelcoinNetwork(env);
  return { network, vault, rpcUrl: rpcOf(env, network) };
}

/** The pass contract stands apart from the tables: it needs a chain and the site's origin, not the vault. */
function loadPass(env: Record<string, string | undefined>, address: Address): NonNullable<AdminEnv["pass"]> {
  const webOrigin = siteOrigin(env);
  if (webOrigin === null) throw new Error("Invalid config key WEB_ORIGIN");
  const network = loadTelcoinNetwork(env);
  return { address, network, rpcUrl: rpcOf(env, network), webOrigin };
}

/** WEB_ORIGIN as an origin, or null when it is not one of a web page. */
function siteOrigin(env: Record<string, string | undefined>): string | null {
  const origin = env.WEB_ORIGIN?.trim() ?? "";
  return URL.canParse(origin) && /^https?:/.test(origin) ? new URL(origin).origin : null;
}

function loadGifts(env: Record<string, string | undefined>, key: Hex, databaseUrl: string, network: TelcoinNetwork | undefined): GiftEnv {
  // Real TEL is never handed out from a web page.
  if (network?.chainId !== Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID)) throw new Error("Invalid config key ADMIN_GIFT_KEY: gifts need PLAYER_VAULT_ADDRESS and work on the Adiri testnet only");
  const webOrigin = siteOrigin(env);
  if (webOrigin === null) throw new Error("Invalid config key WEB_ORIGIN");
  return { key, databaseUrl, webOrigin };
}

/** Names the bad key and never its value: some are secrets. */
export function loadAdminEnv(env: Record<string, string | undefined>): AdminEnv {
  const parsed = schema.safeParse(env);
  if (!parsed.success) throw new Error(`Invalid config key ${String(parsed.error.issues[0]?.path[0] ?? "env")}`);
  const v = parsed.data;
  if (v.ADMIN_PASSWORD === "" && v.ADMIN_PASS_ADDRESS === "") throw new Error("Invalid config key ADMIN_PASSWORD");
  const chain = v.PLAYER_VAULT_ADDRESS === "" ? null : loadChain(env, v.PLAYER_VAULT_ADDRESS as Address);
  const webOrigin = siteOrigin(env);
  return {
    databaseUrl: readOnlyUrl(v.DATABASE_URL),
    serverUrl: v.ADMIN_SERVER_URL.replace(/\/$/, ""),
    host: v.ADMIN_HOST,
    port: v.ADMIN_PORT,
    username: v.ADMIN_USERNAME,
    password: v.ADMIN_PASSWORD,
    pass: v.ADMIN_PASS_ADDRESS === "" ? null : loadPass(env, v.ADMIN_PASS_ADDRESS as Address),
    chain,
    gifts: v.ADMIN_GIFT_KEY === "" ? null : loadGifts(env, v.ADMIN_GIFT_KEY as Hex, v.DATABASE_URL, chain?.network),
    actions: webOrigin === null ? null : { databaseUrl: v.DATABASE_URL, webOrigin },
    houseBots: new Set((v.HOUSE_BOTS.match(/0x[0-9a-fA-F]{40}/g) ?? []).map((a) => a.toLowerCase())),
    tableNumbers: parseTableNumbers(env.TABLE_NUMBERS ?? ""),
  };
}

/** Postgres then opens every transaction read-only and refuses a write by mistake. The role itself could still write. PGlite (tests) takes no options. */
function readOnlyUrl(databaseUrl: string): string {
  if (databaseUrl.startsWith("pglite:")) return databaseUrl;
  const url = new URL(databaseUrl);
  url.searchParams.set("options", "-c default_transaction_read_only=on");
  return url.toString();
}
