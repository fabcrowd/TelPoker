import { createHash } from "node:crypto";
import { z } from "zod";
import type { TxRecord } from "./results.js";

export const verifiedSchema = z.object({
  verifiedAt: z.string(),
  rpcUrl: z.string(),
  chainId: z.number(),
  transactionsChecked: z.number(),
  files: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)),
});
export type Verified = z.infer<typeof verifiedSchema>;

/**
 * results/real files that verify and report may read: never verified.json itself, never a <suite>.failed.json, and never a
 * table or open-table file (`table-*`, `table.*`, `play.*`: a table run is signed by many generated keys, not the test key;
 * it has its own verify step).
 */
const TABLE_RUN_PREFIXES = ["table-", "table.", "play."] as const;

export function isVerifiableResultsFile(name: string): boolean {
  if (!name.endsWith(".json") || name === "verified.json" || name.endsWith(".failed.json")) return false;
  return !TABLE_RUN_PREFIXES.some((prefix) => name.startsWith(prefix));
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export interface OnChainTx {
  chainId: number;
  from: string;
  to: string | null | undefined;
  blockNumber: bigint;
  gasUsed: bigint;
  effectiveGasPrice: bigint;
  status: "success" | "reverted";
  contractAddress: string | null | undefined;
}

const same = (a: string | null | undefined, b: string | null | undefined): boolean => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

/** Pure comparison of one recorded transaction with what the chain reports. Empty list means it checks out. */
export function compareTx(
  recorded: TxRecord,
  context: { presetChainId: number; testAddress: string | undefined },
  onChain: OnChainTx,
): string[] {
  const p: string[] = [];
  const id = recorded.hash;
  if (onChain.chainId !== context.presetChainId) p.push(`${id}: RPC chain ${onChain.chainId}, preset ${context.presetChainId}`);
  if (context.testAddress === undefined) p.push(`${id}: the results file has no testAddress`);
  else if (!same(recorded.from, context.testAddress)) p.push(`${id}: recorded from ${recorded.from} is not the test address`);
  if (!same(onChain.from, recorded.from)) p.push(`${id}: on-chain from ${onChain.from}, recorded ${recorded.from}`);
  if (recorded.to !== undefined && recorded.to !== null) {
    if (!same(onChain.to, recorded.to)) p.push(`${id}: on-chain to ${onChain.to ?? "none"}, recorded ${recorded.to}`);
  } else if (recorded.contractAddress !== undefined && recorded.contractAddress !== null) {
    if (!same(onChain.contractAddress, recorded.contractAddress)) {
      p.push(`${id}: on-chain contract ${onChain.contractAddress ?? "none"}, recorded ${recorded.contractAddress}`);
    }
  } else p.push(`${id}: recorded neither to nor contractAddress`);
  if (onChain.gasUsed.toString() !== recorded.gasUsed) p.push(`${id}: on-chain gasUsed ${onChain.gasUsed}, recorded ${recorded.gasUsed}`);
  if (onChain.effectiveGasPrice.toString() !== recorded.effectiveGasPrice) {
    p.push(`${id}: on-chain effectiveGasPrice ${onChain.effectiveGasPrice}, recorded ${recorded.effectiveGasPrice}`);
  }
  if (onChain.status !== recorded.status) p.push(`${id}: on-chain status ${onChain.status}, recorded ${recorded.status}`);
  if (onChain.blockNumber.toString() !== recorded.blockNumber) p.push(`${id}: on-chain block ${onChain.blockNumber}, recorded ${recorded.blockNumber}`);
  return p;
}
