import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";
import type { Mode } from "../mode.js";
import { RESULTS_ROOT } from "../results.js";
import type { Deployment } from "./deploy.js";
import { defaultRunDir } from "./keys.js";

/** The addresses of a run's contracts: all a rescue needs besides the run's keys. No secret is in it. */
export interface DeploymentRecord {
  registry: Address;
  vault: Address;
  ledger: Address;
  table: number;
  /** Block of the first deployment; absent in records written before it was persisted. */
  deploymentBlock?: bigint;
  /** Contract revision the run deployed; absent in records of the earlier revision (see DEPLOYMENT_REVISION). */
  revision?: number;
}

/**
 * Revision 2: timeouts in seconds, the per-hand fee, `claimHandFees`. A run's record of another revision than the
 * current one cannot be resumed or rescued.
 * Revision 3: the `removeSeat` guard and the covered short big blind. Its ABI is the one of revision 2, but the
 * server of this repo now drives revision 3 only.
 * Revision 4: the vault with `sponsor()`, `sponsorDeposit` and the signed session key. The table's rules are those of
 * revision 3, so the server drives both; a revision 3 vault only lacks the sponsored claim.
 */
export const DEPLOYMENT_REVISION = 4;

/** The first revision whose PlayerVault has `sponsor()`. */
export const SPONSOR_REVISION = 4;

/** The revisions whose rules the server of this repo plays. */
export const SERVER_REVISIONS: readonly number[] = [3, DEPLOYMENT_REVISION];

const addressSchema = z.string().refine((v) => isAddress(v), "not an address").transform((v) => getAddress(v));
const recordSchema = z.object({
  registry: addressSchema, vault: addressSchema, ledger: addressSchema, table: z.number().int().min(1),
  deploymentBlock: z.string().regex(/^[0-9]+$/).transform((v) => BigInt(v)).optional(),
  revision: z.number().int().optional(),
});

const fileFor = (runId: string, dir: string): string => join(dir, `${runId}.deployment.json`);

/** Written right after the deployment, next to the run's keys, so a run that dies at once can still be rescued. */
export function writeDeploymentFile(runId: string, d: Pick<Deployment, "registry" | "vault" | "ledger" | "table" | "deploymentBlock">, dir: string = defaultRunDir()): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(fileFor(runId, dir), `${JSON.stringify({ registry: d.registry, vault: d.vault, ledger: d.ledger, table: d.table, deploymentBlock: String(d.deploymentBlock), revision: DEPLOYMENT_REVISION }, null, 2)}\n`);
}

/** Pure: the deployment from a results file's transaction list. The three creations come first, in deploy order: registry, vault, ledger. */
export function deploymentFromResultsText(text: string): DeploymentRecord | null {
  const parsed = JSON.parse(text) as { confirmedTransactions?: { contractAddress?: string | null; blockNumber?: string }[]; entries?: { txs?: { contractAddress?: string | null; blockNumber?: string }[] }[] };
  const txs = parsed.confirmedTransactions ?? parsed.entries?.flatMap((e) => e.txs ?? []) ?? [];
  const created = txs.filter((t): t is { contractAddress: string; blockNumber?: string } => typeof t.contractAddress === "string" && isAddress(t.contractAddress));
  const [registry, vault, ledger] = created;
  if (registry === undefined || vault === undefined || ledger === undefined) return null;
  const block = registry.blockNumber;
  return recordSchema.parse({ registry: registry.contractAddress, vault: vault.contractAddress, ledger: ledger.contractAddress, table: 1, ...(block !== undefined ? { deploymentBlock: block } : {}) });
}

/** The deployment of a run: its own file first, then the results file of the run (a failed run writes one; table 1 is the first table the deploy creates). */
export function loadDeploymentRecord(runId: string, mode: Mode, dir: string = defaultRunDir(), resultsRoot: string = RESULTS_ROOT): DeploymentRecord {
  const own = fileFor(runId, dir);
  if (existsSync(own)) return recordSchema.parse(JSON.parse(readFileSync(own, "utf8")));
  for (const stem of ["table", "play"]) {
    const file = join(resultsRoot, mode, `${stem}.${runId}.failed.json`);
    if (!existsSync(file)) continue;
    const found = deploymentFromResultsText(readFileSync(file, "utf8"));
    if (found !== null) return found;
  }
  throw new Error(`no deployment is recorded for run ${runId}: neither ${own} nor a failed-run results file of the run exists`);
}

const JUDGED_VOID = /^hand (\d+): hand voided \(reason (\d+)\)$/gm;

/**
 * The voids that the earlier sessions of a run already reported as audit problems, by hand id (decimal). A failed session keeps its
 * problem list in the `failure` text of its own `<stem>.<runId>.failed.json`. A file that cannot be read, or that failed for another
 * cause, reports nothing, so its voids are still judged.
 */
export function judgedVoids(runId: string, mode: Mode, resultsRoot: string = RESULTS_ROOT): Record<string, { reason: number; file: string }> {
  const dir = join(resultsRoot, mode);
  if (!existsSync(dir)) return {};
  const found: Record<string, { reason: number; file: string }> = {};
  for (const file of readdirSync(dir).filter((f) => f.startsWith("play.") && f.endsWith(`.${runId}.failed.json`)).sort()) {
    const failure = failureText(join(dir, file));
    if (!/^\d+ problem\(s\):\n/.test(failure)) continue;
    for (const [, handId, reason] of failure.matchAll(JUDGED_VOID)) found[handId as string] ??= { reason: Number(reason), file };
  }
  return found;
}

function failureText(path: string): string {
  try {
    const { failure } = JSON.parse(readFileSync(path, "utf8")) as { failure?: unknown };
    return typeof failure === "string" ? failure : "";
  } catch {
    return "";
  }
}

/** Pure: why this record cannot be resumed or rescued by the current server; null when it can. */
export function revisionRefusal(record: DeploymentRecord, runId: string): string | null {
  if (record.revision !== undefined && SERVER_REVISIONS.includes(record.revision)) return null;
  return `run ${runId} deployed the earlier revision of the contracts (its deployment record has no revision ${DEPLOYMENT_REVISION}): the new server cannot drive them, so it cannot be resumed here, and a run from before revision 2 cannot be rescued here either. Its vault ${record.vault} still works: the lobby balances in it stay withdrawable by their owners (PlayerVault.withdraw).`;
}

/** The record of a run the current server can drive: throws with the reason for a run of the earlier revision. */
export function loadCurrentDeploymentRecord(runId: string, mode: Mode, dir: string = defaultRunDir(), resultsRoot: string = RESULTS_ROOT): DeploymentRecord {
  const record = loadDeploymentRecord(runId, mode, dir, resultsRoot);
  const refusal = revisionRefusal(record, runId);
  if (refusal !== null) throw new Error(refusal);
  return record;
}

/** Revisions with the table ABI of the current one. The rescue plays no hand: it ends one by the contract's own timeouts and frees the seats. */
const RESCUE_REVISIONS: readonly number[] = [2, 3, DEPLOYMENT_REVISION];

/** The record of a run the rescue can work on: throws with the reason for a run from before revision 2. */
export function loadRescueRecord(runId: string, mode: Mode, dir: string = defaultRunDir(), resultsRoot: string = RESULTS_ROOT): DeploymentRecord {
  const record = loadDeploymentRecord(runId, mode, dir, resultsRoot);
  if (record.revision === undefined || !RESCUE_REVISIONS.includes(record.revision)) throw new Error(revisionRefusal(record, runId) ?? `run ${runId} has a contract revision the rescue does not know`);
  return record;
}

/** The PlayerVault of an earlier run, from its own public deployment record file only (never its keys, never a results file). */
export function loadEarlierVault(runId: string, dir: string = defaultRunDir()): Address {
  const file = fileFor(runId, dir);
  if (!existsSync(file)) throw new Error(`no public deployment record for run ${runId}: ${file} does not exist`);
  return recordSchema.parse(JSON.parse(readFileSync(file, "utf8"))).vault;
}

/** Pure: the first block in [low, high] for which `has` is true, given that it is false before some block and true from there on. Null when it is false at `high`. */
export async function firstBlockWhere(has: (block: bigint) => Promise<boolean>, low: bigint, high: bigint): Promise<bigint | null> {
  if (!(await has(high))) return null;
  let lo = low;
  let hi = high;
  while (lo < hi) {
    const mid = lo + (hi - lo) / 2n;
    if (await has(mid)) hi = mid;
    else lo = mid + 1n;
  }
  return lo;
}
