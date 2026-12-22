import { loadTestKey } from "../src/key.js";
import type { Mode } from "../src/mode.js";
import { RunLog } from "../src/table/chain.js";
import { sweepBack } from "../src/table/fund.js";
import { addressOf, loadRunKeys } from "../src/table/keys.js";

// Returns the leftovers of a crashed run's generated keys to the test wallet: table-sweep.ts <runId> [real]
// The run id is printed at the start of every run and names the key file under ~/.telcoinpoker/table-runs/.
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const runId = args.find((a) => a !== "real");
  if (runId === undefined) throw new Error("usage: table-sweep.ts <runId> [real]");
  const mode: Mode = args.includes("real") ? "real" : "fork";
  const lines = await sweepBack(mode, loadRunKeys(runId), addressOf(loadTestKey()), new RunLog(), (line) => process.stdout.write(`${line}\n`));
  for (const l of lines) process.stdout.write(`${l.name} ${l.address}: swept ${l.sweptWei} wei, left ${l.leftWei}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : "sweep failed"}\n`);
  process.exitCode = 1;
});
