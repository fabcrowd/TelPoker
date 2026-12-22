import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Transaction, TransactionReceipt } from "viem";
import { z } from "zod";
import { RATE_LIMIT_PER_SECOND } from "./rate.js";

export const RESULTS_ROOT = fileURLToPath(new URL("../results", import.meta.url));

const decimalString = z.string().regex(/^\d+$/, "must be a decimal string");
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);

export const txRecordSchema = z.object({
  hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  from: address,
  to: address.nullable().optional(),
  contractAddress: address.nullable().optional(),
  nonce: z.number().int().nonnegative(),
  gasUsed: decimalString,
  effectiveGasPrice: decimalString,
  blockNumber: decimalString,
  transactionIndex: z.number().int().nonnegative(),
  status: z.enum(["success", "reverted"]),
});
export type TxRecord = z.infer<typeof txRecordSchema>;

export const entrySchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  value: z.string(),
  unit: z.string(),
  sampleSize: z.number().int().positive(),
  method: z.string().min(1),
  conditions: z.string().min(1),
  date: z.string().min(8),
  txs: z.array(txRecordSchema).optional(),
});
export type Entry = z.infer<typeof entrySchema>;

export const featureOutcome = z.enum(["present", "absent", "unsupported"]);
export type FeatureOutcome = z.infer<typeof featureOutcome>;

const unconfirmedSchema = z.object({ hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/), nonce: z.number().int().nonnegative() });
export type Unconfirmed = z.infer<typeof unconfirmedSchema>;

export const resultsFileSchema = z.object({
  mode: z.enum(["real", "fork"]),
  suite: z.string().min(1),
  chainId: z.number().int().positive(),
  rpcUrl: z.string().min(1),
  clientVersion: z.string().min(1),
  startedAt: z.string().min(1),
  finishedAt: z.string().min(1),
  testAddress: address.optional(),
  rateLimitPerSecond: z.number().int().positive(),
  entries: z.array(entrySchema),
  features: z.record(z.string(), featureOutcome),
  /** Only in <suite>.failed.json: why the run did not complete. */
  failure: z.string().optional(),
  /** Only in <suite>.failed.json: hashes that were sent but whose receipt never arrived, so the spend can be traced. */
  sentButUnconfirmed: z.array(unconfirmedSchema).optional(),
  /** Only in <suite>.<run>.failed.json: every transaction whose receipt was read before the run ended. */
  confirmedTransactions: z.array(txRecordSchema).optional(),
});
export type ResultsFile = z.infer<typeof resultsFileSchema>;

/** Entry as callers write it: numbers and bigints are accepted and become decimal strings. */
export interface EntryInput {
  id: string;
  label: string;
  value: string | number | bigint;
  unit: string;
  sampleSize: number;
  method: string;
  conditions: string;
  date?: string;
  txs?: TxRecord[];
}

export function toTxRecord(tx: Transaction, receipt: TransactionReceipt): TxRecord {
  return {
    hash: tx.hash,
    from: tx.from,
    to: tx.to,
    contractAddress: receipt.contractAddress ?? null,
    nonce: tx.nonce,
    gasUsed: receipt.gasUsed.toString(),
    effectiveGasPrice: receipt.effectiveGasPrice.toString(),
    blockNumber: receipt.blockNumber.toString(),
    transactionIndex: receipt.transactionIndex,
    status: receipt.status,
  };
}

/** Validates and serialises; throws if the text contains the key (with or without 0x). Pure. */
export function serializeResults(file: ResultsFile, key?: string): string {
  const parsed = resultsFileSchema.parse(file);
  const text = `${JSON.stringify(parsed, null, 2)}\n`;
  if (key !== undefined) {
    const bare = key.replace(/^0x/, "").toLowerCase();
    if (text.toLowerCase().includes(bare)) throw new Error("Refusing to write results: the text contains the test key");
  }
  return text;
}

export interface RecorderOptions {
  mode: "real" | "fork";
  suite: string;
  chainId: number;
  rpcUrl: string;
  testAddress?: string;
  /** Checked against the serialised text before anything is written. */
  key?: string;
  /** Output root; defaults to adiri/results. */
  dir?: string;
}

export interface FailedRun {
  failure: string;
  sentButUnconfirmed: Unconfirmed[];
  confirmed: TxRecord[];
}

export interface FlushOptions {
  /** Writes <suite>.<run start>.failed.json with what was recorded so far; <suite>.json and other runs' files are left untouched. */
  failed?: FailedRun;
}

export interface Recorder {
  record(entry: EntryInput): void;
  feature(name: string, outcome: FeatureOutcome): void;
  features(): Readonly<Record<string, FeatureOutcome>>;
  setClientVersion(version: string): void;
  /**
   * Writes results/<mode>/<suite>.json for a completed run (and deletes this run's own failed file), or this run's
   * <suite>.<run start>.failed.json with `failed`, and returns the path. A completed run with no entries is refused,
   * so an empty file can never replace a good one.
   */
  flush(options?: FlushOptions): string;
  /** Path of this run's failed or in-progress file. The name carries the run start, so a later run never overwrites it. */
  failedPath(): string;
  entryCount(): number;
}

export function createRecorder(options: RecorderOptions): Recorder {
  const startedAt = new Date().toISOString();
  const entries: Entry[] = [];
  const features: Record<string, FeatureOutcome> = {};
  let clientVersion = "unknown";
  const root = options.dir ?? RESULTS_ROOT;
  const runStamp = startedAt.replace(/[:.]/g, "-");
  const failedPath = join(root, options.mode, `${options.suite}.${runStamp}.failed.json`);
  return {
    failedPath: () => failedPath,
    entryCount: () => entries.length,
    record(entry) {
      const { value, date, ...rest } = entry;
      entries.push(entrySchema.parse({ ...rest, value: String(value), date: date ?? new Date().toISOString() }));
    },
    feature(name, outcome) {
      features[name] = outcome;
    },
    features: () => ({ ...features }),
    setClientVersion(version) {
      clientVersion = version;
    },
    flush(flushOptions = {}) {
      const { failed } = flushOptions;
      if (failed === undefined && entries.length === 0) throw new Error("Refusing to write results: no entries were recorded");
      const file: ResultsFile = {
        mode: options.mode,
        suite: options.suite,
        chainId: options.chainId,
        rpcUrl: options.rpcUrl,
        clientVersion,
        startedAt,
        finishedAt: new Date().toISOString(),
        ...(options.testAddress !== undefined ? { testAddress: options.testAddress } : {}),
        rateLimitPerSecond: RATE_LIMIT_PER_SECOND,
        entries,
        features,
        ...(failed !== undefined
          ? { failure: failed.failure, sentButUnconfirmed: failed.sentButUnconfirmed, confirmedTransactions: failed.confirmed }
          : {}),
      };
      const text = serializeResults(file, options.key);
      const path = failed !== undefined ? failedPath : join(root, options.mode, `${options.suite}.json`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text, "utf8");
      if (failed === undefined) rmSync(failedPath, { force: true });
      return path;
    },
  };
}
