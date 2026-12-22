import type { ChildProcess } from "node:child_process";
import { createReadClient } from "../src/client.js";
import { loadTestKey } from "../src/key.js";
import { rpcUrlFor, type Mode } from "../src/mode.js";
import { ADIRI } from "../src/network.js";
import { forgeBuild, startFork } from "../src/table/anvil.js";
import type { AuditReport } from "../src/table/auditTypes.js";
import { RunLog } from "../src/table/chain.js";
import { PLAYER_COUNT } from "../src/table/config.js";
import { sweepBack, type SweepLine } from "../src/table/fund.js";
import { addressOf, allSecrets, redactAll } from "../src/table/keys.js";
import { auditContext, finishRun, fullMix, playMix, setupRun, type PartialRun, type RunContext } from "../src/table/session.js";
import { buildResults, writeResults } from "../src/table/tableResults.js";
import { verifyRecordedTransactions } from "../src/table/verifyReal.js";
import { claimedFeesEntry } from "../src/table/browser/finish.js";

const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

function printSummary(report: AuditReport): void {
  const s = report.summary;
  print(`Audit summary: ${s.hands} hands (${s.settled} settled, ${s.voided} voided), ${s.transactions} transactions.`);
  for (const [id, kinds] of Object.entries(s.perHand)) print(`  hand ${id}: ${Object.entries(kinds).map(([k, n]) => `${k} ${n}`).join(", ")}`);
  print("  gas per call kind (count, min / median / max):");
  for (const [kind, g] of Object.entries(s.gasByKind)) print(`    ${kind}: ${g.count}, ${g.min} / ${g.median} / ${g.max}`);
}

async function clientVersion(mode: Mode): Promise<string> {
  try {
    return String(await createReadClient(mode).request({ method: "web3_clientVersion" } as never));
  } catch {
    return "unknown";
  }
}

async function main(): Promise<number> {
  const mode: Mode = process.argv.slice(2).includes("real") ? "real" : "fork";
  const partial: PartialRun = {};
  let anvil: ChildProcess | undefined;
  let ctx: RunContext | undefined;
  let report: AuditReport | undefined;
  let failure: string | undefined;
  let sweeps: SweepLine[] = [];
  const startedAt = new Date().toISOString();
  try {
    await forgeBuild();
    if (mode === "fork") {
      anvil = await startFork();
      const started = anvil;
      process.once("exit", () => started.kill());
    }
    ctx = await setupRun(mode, PLAYER_COUNT, print, partial);
    await playMix(ctx, fullMix());
    const balances = await finishRun(ctx);
    ({ report } = await auditContext(ctx, balances));
    printSummary(report);
    if (report.problems.length > 0) failure = `${report.problems.length} audit problem(s):\n${report.problems.join("\n")}`;
  } catch (error) {
    failure = redactAll(error instanceof Error ? error.message : String(error), partial.keys !== undefined ? allSecrets(partial.keys) : []);
  }

  // Sweep-back runs after a failure too, so a crashed run returns what it can to the test wallet.
  const keys = ctx?.keys ?? partial.keys;
  const log = ctx?.log ?? partial.log ?? new RunLog();
  const testAddress = addressOf(loadTestKey());
  if (keys !== undefined) {
    try {
      sweeps = await sweepBack(mode, keys, testAddress, log, print);
      print(`Swept back ${sweeps.reduce((a, s) => a + s.sweptWei, 0n)} wei from ${sweeps.filter((s) => s.sweptWei > 0n).length} key(s).`);
    } catch (error) {
      print(`sweep-back failed: ${redactAll(error instanceof Error ? error.message : String(error), allSecrets(keys))}`);
    }
  }

  let resultsPath = "";
  if (keys !== undefined && ctx !== undefined) {
    const built = buildResults({
      mode, chainId: ADIRI.chainId, rpcUrl: rpcUrlFor(mode), clientVersion: await clientVersion(mode), startedAt, testAddress,
      plan: ctx.plan, report, txs: log.txs, sweeps, rngSeed: ctx.rngSeed, failure,
    });
    const file = { ...built, entries: [...built.entries, claimedFeesEntry(ctx.feesClaimedWei, mode === "fork" ? "ANVIL FORK of the Adiri RPC (not the real chain); chain-only run" : "real chain; chain-only run")] };
    resultsPath = writeResults(file, allSecrets(keys), keys.runId);
    print(`Results written to ${resultsPath}`);
    if (mode === "real" && failure === undefined) {
      const addresses = [testAddress, ctx.deployment.relayer, ctx.deployment.treasury, ...ctx.env.players.map((p) => p.wallet.signer.address)];
      const verified = await verifyRecordedTransactions(createReadClient("real"), resultsPath, addresses);
      print(`Verify: ${verified.checked} transactions re-read from the real RPC.`);
      if (verified.problems.length > 0) failure = `verify failed:\n${verified.problems.join("\n")}`;
    }
  }
  anvil?.kill();
  if (failure !== undefined) {
    print(`ADIRI table-chain ${mode}: FAIL`);
    print(failure);
    return 1;
  }
  print(`ADIRI table-chain ${mode}: PASS`);
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : "table-chain failed"}\n`);
    process.exitCode = 1;
  },
);
