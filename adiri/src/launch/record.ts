import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAddress, isAddress } from "viem";
import { z } from "zod";
import { ADIRI } from "../network.js";
import type { Deployment } from "../table/deploy.js";
import { DEPLOYMENT_REVISION, SERVER_REVISIONS } from "../table/deployFile.js";
import { launchTableSchema, plain, tableInput } from "./config.js";
import type { LaunchTarget } from "./paths.js";

const address = z.string().refine((v) => isAddress(v), "not an address").transform((v) => getAddress(v));
const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/).transform((v) => v as `0x${string}`);

// Strict on every level: nothing but these public values can be in a record.
const recordSchema = z.strictObject({
  network: z.literal("adiri"),
  mode: z.enum(["real", "fork"]),
  chainId: z.number().int().positive(),
  revision: z.number().int().positive(),
  configHash: hash,
  deployedAt: z.string().min(1),
  /** Block of the first contract creation: every log of the launch is at or after it. */
  deploymentBlock: z.string().regex(/^[0-9]+$/).transform((v) => BigInt(v)),
  contracts: z.strictObject({ registry: address, vault: address, ledger: address }),
  roles: z.strictObject({ operator: address, compliance: address, relayer: address, treasury: address }),
  tables: z.array(z.strictObject({ id: z.number().int().positive(), config: launchTableSchema })).min(1),
  transactions: z.array(z.strictObject({ kind: z.string().min(1), hash })),
});
/** Public values of one launch: what the server, the web page and the operator commands need to find it. */
export type LaunchRecord = z.output<typeof recordSchema>;

/** Pure: the record's file text, checked by reading it back. */
export function recordText(record: LaunchRecord): string {
  const text = `${JSON.stringify(plain(record), null, 2)}\n`;
  parseRecord(text);
  return text;
}

/**
 * The contract revisions whose records the launch tools read. Their table ABI is one and these tools play no hand, so the
 * old deployment is wound down (paused, drained, swept) with this code before the new one is deployed. Only what a
 * revision 4 vault added (the sponsor) is asked for by revision.
 */
export const LAUNCH_TOOL_REVISIONS = [2, 3, 4] as const;

/** Refuses what would put the server of this code on contracts whose rules it does not play by. */
export function assertCurrentRevision(record: Pick<LaunchRecord, "revision">): void {
  if (SERVER_REVISIONS.includes(record.revision)) return;
  throw new Error(`the deployment record has contract revision ${record.revision}: the server of this code plays hands by revision ${DEPLOYMENT_REVISION}'s rules and must not be pointed at these contracts, deploy again (docs/LAUNCH.md section 9a)`);
}

/** Pure: a record this code can work with. Refuses another chain and another contract revision. */
export function parseRecord(text: string): LaunchRecord {
  const record = recordSchema.parse(JSON.parse(text));
  if (record.chainId !== ADIRI.chainId) throw new Error(`the deployment record is for chain ${record.chainId}, the Adiri preset is ${ADIRI.chainId}`);
  if (!(LAUNCH_TOOL_REVISIONS as readonly number[]).includes(record.revision)) throw new Error(`the deployment record has contract revision ${record.revision}, this code drives revision ${DEPLOYMENT_REVISION}`);
  return record;
}

export function loadRecord(target: Pick<LaunchTarget, "mode" | "recordFile">): LaunchRecord {
  if (!existsSync(target.recordFile)) throw new Error(`nothing is deployed for this launch: ${target.recordFile} does not exist`);
  const record = parseRecord(readFileSync(target.recordFile, "utf8"));
  if (record.mode !== target.mode) throw new Error(`${target.recordFile} records a ${record.mode} deployment, not a ${target.mode} one`);
  return record;
}

/** Refuses a second deployment of the same launch unless it is asked for. */
export function assertNotDeployed(target: Pick<LaunchTarget, "recordFile">, again: boolean): void {
  if (existsSync(target.recordFile) && !again) throw new Error(`this launch is already deployed (${target.recordFile}); use --again for a second deployment, which starts empty: the first one keeps its players' balances`);
}

/** Writes the record and its copy. An earlier record is kept next to it under its own block number, because its vault may still hold players' TEL. */
export function writeRecord(target: LaunchTarget, record: LaunchRecord): string[] {
  const text = recordText(record);
  const written: string[] = [];
  mkdirSync(dirname(target.recordFile), { recursive: true });
  if (existsSync(target.recordFile)) {
    const earlier = parseRecord(readFileSync(target.recordFile, "utf8"));
    const kept = target.recordFile.replace(/\.json$/, `.${earlier.deploymentBlock}.json`);
    renameSync(target.recordFile, kept);
    written.push(kept);
  }
  mkdirSync(target.resultsDir, { recursive: true });
  const copy = join(target.resultsDir, `deployment.adiri.${record.deploymentBlock}.json`);
  for (const file of [target.recordFile, copy]) {
    writeFileSync(file, text);
    written.push(file);
  }
  return written;
}

/**
 * Rewrites the record of the same deployment (more tables), and its copy. Each file is written beside itself and renamed
 * over, so a crash leaves the old text or the new one, never half of one.
 */
export function updateRecord(target: LaunchTarget, record: LaunchRecord): void {
  const text = recordText(record);
  if (loadRecord(target).deploymentBlock !== record.deploymentBlock) throw new Error(`${target.recordFile} records another deployment; it is not rewritten`);
  mkdirSync(target.resultsDir, { recursive: true });
  for (const file of [join(target.resultsDir, `deployment.adiri.${record.deploymentBlock}.json`), target.recordFile]) {
    writeFileSync(`${file}.tmp`, text);
    renameSync(`${file}.tmp`, file);
  }
}

/** Pure: one table of the launch as the existing table helpers take it. */
export function deploymentOf(record: LaunchRecord, tableId: number): Deployment {
  const table = record.tables.find((t) => t.id === tableId);
  if (table === undefined) throw new Error(`the deployment has no table ${tableId}`);
  return {
    ...record.contracts, treasury: record.roles.treasury, relayer: record.roles.relayer, operator: record.roles.operator, table: tableId,
    deploymentBlock: record.deploymentBlock, config: tableInput(table.config, record.roles.relayer), txHashes: record.transactions.map((t) => t.hash),
  };
}
