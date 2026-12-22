import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createReadClient } from "../src/client.js";
import { rpcUrlFor } from "../src/mode.js";
import { ADIRI } from "../src/network.js";
import { RESULTS_ROOT, resultsFileSchema } from "../src/results.js";
import { compareTx, isVerifiableResultsFile, sha256Hex, type Verified } from "../src/verify.js";

// Re-reads every recorded transaction from the preset RPC (no env override) and records the sha256 of each verified file.
async function main(): Promise<number> {
  const dir = join(RESULTS_ROOT, "real");
  const names = readdirSync(dir).filter(isVerifiableResultsFile);
  if (names.length === 0) throw new Error(`no results files in ${dir}`);
  const client = createReadClient("real");
  const chainId = await client.getChainId();
  const files: Record<string, string> = {};
  const problems: string[] = [];
  let checked = 0;

  for (const name of names) {
    const text = readFileSync(join(dir, name), "utf8");
    const file = resultsFileSchema.parse(JSON.parse(text));
    if (file.mode !== "real") throw new Error(`${name}: mode is ${file.mode}; only real results can be verified`);
    if (file.chainId !== ADIRI.chainId) problems.push(`${name}: recorded chain ${file.chainId}, preset ${ADIRI.chainId}`);
    for (const record of file.entries.flatMap((e) => e.txs ?? [])) {
      const [tx, receipt] = await Promise.all([
        client.getTransaction({ hash: record.hash as `0x${string}` }),
        client.getTransactionReceipt({ hash: record.hash as `0x${string}` }),
      ]);
      problems.push(
        ...compareTx(
          record,
          { presetChainId: ADIRI.chainId, testAddress: file.testAddress },
          {
            chainId,
            from: tx.from,
            to: tx.to,
            blockNumber: receipt.blockNumber,
            gasUsed: receipt.gasUsed,
            effectiveGasPrice: receipt.effectiveGasPrice,
            status: receipt.status,
            contractAddress: receipt.contractAddress,
          },
        ),
      );
      checked += 1;
    }
    files[name] = sha256Hex(text);
  }

  if (problems.length > 0) {
    process.stderr.write(`ADIRI verify FAILED:\n${problems.join("\n")}\n`);
    return 1;
  }
  const verified: Verified = {
    verifiedAt: new Date().toISOString(),
    rpcUrl: rpcUrlFor("real"),
    chainId,
    transactionsChecked: checked,
    files,
  };
  writeFileSync(join(dir, "verified.json"), `${JSON.stringify(verified, null, 2)}\n`, "utf8");
  process.stdout.write(`ADIRI verify: ${checked} transactions checked in ${names.length} files\n`);
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : "verify failed"}\n`);
    process.exitCode = 1;
  },
);
