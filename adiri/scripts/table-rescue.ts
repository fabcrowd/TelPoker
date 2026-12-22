import { loadTestKey } from "../src/key.js";
import type { Mode } from "../src/mode.js";
import { makeActor } from "../src/table/chain.js";
import { loadCurrentDeploymentRecord } from "../src/table/deployFile.js";
import type { Deployment } from "../src/table/deploy.js";
import { addressOf, loadRunKeys } from "../src/table/keys.js";
import { runRescue } from "../src/table/rescueRun.js";
import { loadAllArtifacts } from "../src/table/artifacts.js";

// Gets the TEL of a dead run out of the contracts: table-rescue.ts <runId> [real]
// The run id is printed at the start of every table run and names the key file under ~/.telcoinpoker/table-runs/.
// Every call is checked with eth_call first. Keys are never printed. Every signer refuses a chain other than Adiri's.

const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const runId = args.find((a) => a !== "real");
  if (runId === undefined) throw new Error("usage: table-rescue.ts <runId> [real]");
  const mode: Mode = args.includes("real") ? "real" : "fork";
  const keys = loadRunKeys(runId);
  const record = loadCurrentDeploymentRecord(runId, mode);
  const operator = await makeActor("operator", loadTestKey(), mode);
  const client = operator.signer.publicClient;
  const config = (await client.readContract({ address: record.ledger, abi: loadAllArtifacts().HandLedger.abi, functionName: "tableConfig", args: [record.table] })) as Deployment["config"];
  const deployment: Deployment = {
    ...record, treasury: addressOf(keys.treasury), relayer: addressOf(keys.relayer), operator: operator.signer.address,
    deploymentBlock: 0n, config, txHashes: [],
  };
  if (deployment.relayer.toLowerCase() !== String(config.relayer).toLowerCase()) throw new Error(`the run's relayer key is not the relayer of table ${record.table}: this is not the run's deployment`);
  print(`Rescue of run ${runId} on ${mode}: ledger ${record.ledger}, vault ${record.vault}, table ${record.table}, ${keys.players.length} player keys.`);
  const outcome = await runRescue({ mode, keys, deployment, operator, testWallet: addressOf(loadTestKey()), print });
  for (const line of outcome.lines) print(line);
  print(outcome.complete ? `ADIRI table rescue ${mode}: COMPLETE` : `ADIRI table rescue ${mode}: INCOMPLETE`);
  return outcome.complete ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : "rescue failed"}\n`);
    process.exitCode = 1;
  },
);
