import { readFileSync } from "node:fs";
import type { Hex, PublicClient } from "viem";
import { resultsFileSchema } from "../results.js";
import { ADIRI } from "../network.js";
import { compareTx } from "../verify.js";

/**
 * Re-reads every transaction recorded in a table results file from the real RPC and compares chain ID, sender, target,
 * gas, fee price, status and block. A table run has many senders, so the sender check is: it is one of the run's addresses.
 * Returns the problems; an empty list means every hash checks out.
 */
export async function verifyRecordedTransactions(client: PublicClient, path: string, runAddresses: readonly string[]): Promise<{ checked: number; problems: string[] }> {
  const file = resultsFileSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  const problems: string[] = [];
  if (file.mode !== "real") return { checked: 0, problems: [`${path}: mode is ${file.mode}; only real results can be verified`] };
  const known = new Set(runAddresses.map((a) => a.toLowerCase()));
  const chainId = await client.getChainId();
  let checked = 0;
  for (const record of file.entries.flatMap((e) => e.txs ?? [])) {
    const [tx, receipt] = await Promise.all([client.getTransaction({ hash: record.hash as Hex }), client.getTransactionReceipt({ hash: record.hash as Hex })]);
    if (!known.has(record.from.toLowerCase())) problems.push(`${record.hash}: sender ${record.from} is not one of the run's addresses`);
    problems.push(
      ...compareTx(
        record,
        { presetChainId: ADIRI.chainId, testAddress: record.from },
        { chainId, from: tx.from, to: tx.to, blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed, effectiveGasPrice: receipt.effectiveGasPrice, status: receipt.status, contractAddress: receipt.contractAddress },
      ),
    );
    checked += 1;
  }
  if (checked === 0) problems.push(`${path}: no transactions recorded`);
  return { checked, problems };
}
