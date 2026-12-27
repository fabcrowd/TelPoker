import { readFileSync } from "node:fs";
import { keccak256, stringToHex, type Address, type Hex } from "viem";
import { z } from "zod";
import type { TableConfigInput } from "../table/deploy.js";

// The launch config file (infra/launch/adiri.json). Public values only. Every TEL amount is wei, written as a decimal string.

const weiSchema = z.string().regex(/^(0|[1-9][0-9]*)$/, "must be a whole number of wei as a decimal string").transform((v) => BigInt(v));
const positiveWei = weiSchema.refine((v) => v > 0n, "must be more than 0 wei");
const seconds = z.number().int().max(86_400);

/** The server refuses a table with a shorter act clock (server/src/table/timeGate.ts). */
const MIN_ACT_TIMEOUT_SECONDS = 15;
/** The server's seed wait (20 s) plus its 10 s margin. */
const MIN_SEED_TIMEOUT_SECONDS = 30;
/** The contract's limits (TableVault.createTable). */
const MAX_RAKE_BPS = 1_000;
const MAX_TABLES = 10;
/** A tournament starts every player with this many big blinds, and its smallest buy-in is that stack (PLAN 3.18). */
const TOURNAMENT_STACK_BIG_BLINDS = 100n;
/** `setBlindLevel` allows a big blind up to a twentieth of the maximum buy-in: this leaves room for six doublings. */
const TOURNAMENT_BLIND_LEVELS = 6n;
const MIN_BIG_BLINDS_IN_MAX_BUY_IN = 20n;

export const launchTableSchema = z
  .strictObject({
    smallBlindWei: positiveWei,
    bigBlindWei: positiveWei,
    minBuyInWei: positiveWei,
    maxBuyInWei: positiveWei,
    maxSeats: z.number().int().min(2).max(9),
    rakeBps: z.number().int().min(0).max(MAX_RAKE_BPS),
    rakeCapWei: weiSchema,
    actTimeoutSeconds: seconds.min(MIN_ACT_TIMEOUT_SECONDS),
    seedTimeoutSeconds: seconds.min(MIN_SEED_TIMEOUT_SECONDS),
    settleTimeoutSeconds: seconds.min(1),
    handFeeWei: weiSchema,
    /** Server-side only: how many house bots sit at this table. Optional, so that a table without bots reads and hashes as before. */
    houseBots: z.number().int().min(0).optional(),
    /** Absent: a cash game. */
    kind: z.literal("tournament").optional(),
    /** Server-side only: the table is out of the server's settings and stays on the contract. Read from the config file, never from the record. */
    closed: z.literal(true).optional(),
  })
  .refine((t) => t.kind !== "tournament" || t.rakeBps === 0, { message: "a tournament table takes no rake", path: ["rakeBps"] })
  .refine((t) => t.kind !== "tournament" || t.handFeeWei === 0n, { message: "a tournament table takes no hand fee", path: ["handFeeWei"] })
  .refine((t) => t.kind !== "tournament" || (t.houseBots ?? 0) === 0, { message: "a tournament table has no house bots", path: ["houseBots"] })
  .refine((t) => t.kind !== "tournament" || t.minBuyInWei === TOURNAMENT_STACK_BIG_BLINDS * t.bigBlindWei, { message: "the minimum buy-in of a tournament table is exactly 100 big blinds", path: ["minBuyInWei"] })
  .refine((t) => t.kind !== "tournament" || t.maxBuyInWei >= MIN_BIG_BLINDS_IN_MAX_BUY_IN * (t.bigBlindWei << TOURNAMENT_BLIND_LEVELS), { message: "the maximum buy-in of a tournament table is at least 20 times the big blind at level 6", path: ["maxBuyInWei"] })
  .refine((t) => (t.houseBots ?? 0) < t.maxSeats, { message: "houseBots must leave at least one seat for a person", path: ["houseBots"] })
  .refine((t) => t.bigBlindWei >= t.smallBlindWei, "bigBlindWei must be at least smallBlindWei")
  .refine((t) => t.minBuyInWei <= t.maxBuyInWei, "minBuyInWei must be at most maxBuyInWei")
  .refine((t) => t.minBuyInWei > t.handFeeWei, "minBuyInWei must be more than handFeeWei")
  .refine((t) => t.handFeeWei <= t.bigBlindWei, "handFeeWei must be at most bigBlindWei");
export type LaunchTable = z.output<typeof launchTableSchema>;

const launchConfigSchema = z
  .strictObject({
    network: z.literal("adiri"),
    tables: z.array(launchTableSchema).min(1).max(MAX_TABLES),
    funding: z.strictObject({
      /** What the deployment sends to the relayer. */
      relayerStartWei: positiveWei,
      /** `launch:status` marks the relayer LOW under this balance. */
      relayerLowWei: positiveWei,
      /** What the deployment sends to the compliance signer, for its own gas. */
      complianceGasWei: positiveWei,
      /** What the operator keeps for its own gas. */
      operatorGasReserveWei: positiveWei,
      /** What one claim of test TEL sends. Without it the server's own default applies. */
      faucetClaimWei: positiveWei.optional(),
    }),
  })
  .refine((c) => c.funding.relayerLowWei < c.funding.relayerStartWei, "relayerLowWei must be under relayerStartWei");
export type LaunchConfig = z.output<typeof launchConfigSchema>;

/** Pure: the validated config, or an error that names every bad field. Unknown keys are refused. */
export function parseLaunchConfig(text: string): LaunchConfig {
  const parsed = launchConfigSchema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error(`the launch config is not valid:\n${parsed.error.issues.map((i) => `${i.path.join(".") || "file"}: ${i.message}`).join("\n")}`);
  return parsed.data;
}

export const loadLaunchConfig = (file: string): LaunchConfig => parseLaunchConfig(readFileSync(file, "utf8"));

/** Wei amounts back to decimal strings, for a file or a hash. */
export const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? String(v) : v)));

/** Pure: keccak256 of the validated config in the schema's field order, so whitespace and key order in the file do not change it. */
export const configHash = (config: LaunchConfig): Hex => keccak256(stringToHex(JSON.stringify(plain(config))));

/** Pure: the ids of the tables the config says are out of service. */
export const closedTables = (config: Pick<LaunchConfig, "tables">): ReadonlySet<number> => new Set(config.tables.flatMap((t, i) => (t.closed === true ? [i + 1] : [])));

/** Pure: a table as the deployment record holds it. `closed` is no property of the table on the chain. */
export const recordedTable = ({ closed: _closed, ...table }: LaunchTable): LaunchTable => table;

/** Pure: the contract's TableConfig of a launch table. */
export function tableInput(t: LaunchTable, relayer: Address): TableConfigInput {
  return {
    smallBlind: t.smallBlindWei, bigBlind: t.bigBlindWei, minBuyIn: t.minBuyInWei, maxBuyIn: t.maxBuyInWei, maxSeats: t.maxSeats,
    rakeBps: t.rakeBps, rakeCap: t.rakeCapWei, actTimeout: t.actTimeoutSeconds, seedTimeout: t.seedTimeoutSeconds, settleTimeout: t.settleTimeoutSeconds,
    relayer, handFee: t.handFeeWei,
  };
}

/** One house bot: the table it sits at and the number of its key file (`bot-<n>.key`), counted from 1 over all tables. */
export interface BotSlot {
  tableId: number;
  bot: number;
}

/** Pure: the house bots of these tables, in table order. */
export function botSlots(tables: readonly { id: number; config: Pick<LaunchTable, "houseBots"> }[]): BotSlot[] {
  const seated = tables.flatMap((t) => Array.from({ length: t.config.houseBots ?? 0 }, () => t.id));
  return seated.map((tableId, i) => ({ tableId, bot: i + 1 }));
}

/** Pure: how many house-bot keys the config asks for. */
export const botCount = (config: LaunchConfig): number => botSlots(config.tables.map((t, i) => ({ id: i + 1, config: t }))).length;

/** Pure: what the operator must hold before a deployment starts. */
export function operatorNeedWei(config: LaunchConfig): bigint {
  const f = config.funding;
  return f.relayerStartWei + f.complianceGasWei + f.operatorGasReserveWei;
}
