import { isAddress, type Address } from "viem";
import { z } from "zod";
import { presetFor } from "./presets.js";

export const SOURCE_CHAINS = ["ethereum", "polygon", "base"] as const;
export type SourceChain = (typeof SOURCE_CHAINS)[number];

/** Telcoin Network native currency is TEL with 18 decimals. */
export const NATIVE_CURRENCY = { name: "Telcoin", symbol: "TEL", decimals: 18 } as const;

export class ConfigError extends Error {
  constructor(
    message: string,
    readonly key?: string,
  ) {
    super(message);
    this.name = "ConfigError";
  }
}

const addressSchema = z
  .string()
  .refine((v) => isAddress(v, { strict: false }), { message: "not a valid EVM address" })
  .transform((v) => v as Address);

const chainIdSchema = z.coerce.number().int().positive();

const networkSchema = z.object({
  chainId: chainIdSchema,
  chainName: z.string().min(1),
  rpcUrls: z.array(z.url()).min(1),
  blockExplorerUrls: z.array(z.url()).optional(),
  nativeCurrency: z.object({
    name: z.string(),
    symbol: z.string(),
    decimals: z.literal(18),
  }),
});

const sourceSchema = z.object({
  chainId: chainIdSchema,
  tel3: addressSchema,
  legacyTel: addressSchema.optional(),
  tokenMigration: addressSchema.optional(),
  mintBurnWrapper: addressSchema,
  telcoinBridge: addressSchema,
});

const eidSchema = z.coerce.number().int().positive();

export type TelcoinNetwork = z.infer<typeof networkSchema>;
export type SourceConfig = z.infer<typeof sourceSchema>;
export interface TelcoinConfig {
  network: TelcoinNetwork;
  sources: Partial<Record<SourceChain, SourceConfig>>;
  telcoinNetworkEid: number;
}

export type Env = Record<string, string | undefined>;

function present(env: Env, key: string): string | undefined {
  const v = env[key]?.trim();
  return v ? v : undefined;
}

function required(env: Env, key: string): string {
  const v = present(env, key);
  if (v === undefined) throw new ConfigError(`Missing required config key ${key}`, key);
  return v;
}

function parseKey<T>(schema: z.ZodType<T>, value: unknown, key: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const detail = result.error.issues.map((i) => i.message).join("; ");
    throw new ConfigError(`Invalid config key ${key}: ${detail}`, key);
  }
  return result.data;
}

function list(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function loadNetwork(env: Env): TelcoinNetwork {
  // Preset values (src/presets.ts) are already merged into env by withPreset.
  const chainId = present(env, "TELCOIN_CHAIN_ID");
  const chainName = present(env, "TELCOIN_CHAIN_NAME");
  const rpc = present(env, "TELCOIN_RPC_URLS");
  const explorer = present(env, "TELCOIN_EXPLORER_URLS");

  if (chainId === undefined) throw new ConfigError("Missing required config key TELCOIN_CHAIN_ID", "TELCOIN_CHAIN_ID");
  if (chainName === undefined) throw new ConfigError("Missing required config key TELCOIN_CHAIN_NAME", "TELCOIN_CHAIN_NAME");
  if (rpc === undefined) throw new ConfigError("Missing required config key TELCOIN_RPC_URLS", "TELCOIN_RPC_URLS");

  const candidate = {
    chainId,
    chainName,
    rpcUrls: list(rpc),
    blockExplorerUrls: explorer !== undefined ? list(explorer) : undefined,
    nativeCurrency: NATIVE_CURRENCY,
  };
  const result = networkSchema.safeParse(candidate);
  if (!result.success) {
    const issue = result.error.issues[0];
    const key = issue?.path[0] === "rpcUrls" ? "TELCOIN_RPC_URLS" : issue?.path[0] === "blockExplorerUrls" ? "TELCOIN_EXPLORER_URLS" : "TELCOIN_CHAIN_ID";
    throw new ConfigError(`Invalid config key ${key}: ${issue?.message ?? "invalid"}`, key);
  }
  return result.data;
}

function loadSource(env: Env, chain: SourceChain): SourceConfig | undefined {
  const p = chain.toUpperCase();
  const keys = {
    chainId: `${p}_CHAIN_ID`,
    tel3: `${p}_TEL3`,
    legacyTel: `${p}_LEGACY_TEL`,
    tokenMigration: `${p}_TOKEN_MIGRATION`,
    mintBurnWrapper: `${p}_MINT_BURN_WRAPPER`,
    telcoinBridge: `${p}_TELCOIN_BRIDGE`,
  } as const;

  const anySet = Object.values(keys).some((k) => present(env, k) !== undefined);
  if (!anySet) return undefined;

  const legacyRaw = present(env, keys.legacyTel);
  const migrationRaw = present(env, keys.tokenMigration);
  if ((legacyRaw === undefined) !== (migrationRaw === undefined)) {
    const missing = legacyRaw === undefined ? keys.legacyTel : keys.tokenMigration;
    throw new ConfigError(`Missing required config key ${missing} (legacy upgrade needs both ${keys.legacyTel} and ${keys.tokenMigration})`, missing);
  }

  return {
    chainId: parseKey(chainIdSchema, required(env, keys.chainId), keys.chainId),
    tel3: parseKey(addressSchema, required(env, keys.tel3), keys.tel3),
    legacyTel: legacyRaw === undefined ? undefined : parseKey(addressSchema, legacyRaw, keys.legacyTel),
    tokenMigration: migrationRaw === undefined ? undefined : parseKey(addressSchema, migrationRaw, keys.tokenMigration),
    mintBurnWrapper: parseKey(addressSchema, required(env, keys.mintBurnWrapper), keys.mintBurnWrapper),
    telcoinBridge: parseKey(addressSchema, required(env, keys.telcoinBridge), keys.telcoinBridge),
  };
}

function withPreset(env: Env): Env {
  const explicit = Object.fromEntries(Object.entries(env).filter(([, v]) => v?.trim()));
  return { ...presetFor(env.TELCOIN_NETWORK), ...explicit };
}

/**
 * Network values only (chain ID, name, RPC, explorer), with the same presets and overrides as loadTelcoinConfig.
 * For callers that never bridge, such as the Adiri test harness: the adiri preset carries no source chain.
 */
export function loadTelcoinNetwork(rawEnv: Env): TelcoinNetwork {
  return loadNetwork(withPreset(rawEnv));
}

/**
 * Builds the config from env-style keys. TELCOIN_NETWORK=mainnet|adiri fills verified preset values (src/presets.ts);
 * explicit keys override them. Fails fast naming the offending key.
 */
export function loadTelcoinConfig(rawEnv: Env): TelcoinConfig {
  const env = withPreset(rawEnv);
  const network = loadNetwork(env);
  const telcoinNetworkEid = parseKey(eidSchema, required(env, "TELCOIN_NETWORK_EID"), "TELCOIN_NETWORK_EID");

  const sources: Partial<Record<SourceChain, SourceConfig>> = {};
  for (const chain of SOURCE_CHAINS) {
    const source = loadSource(env, chain);
    if (source) sources[chain] = source;
  }
  if (Object.keys(sources).length === 0) {
    throw new ConfigError("No source chain configured: set the ETHEREUM_*, POLYGON_* or BASE_* keys", "ETHEREUM_CHAIN_ID");
  }
  return { network, sources, telcoinNetworkEid };
}
