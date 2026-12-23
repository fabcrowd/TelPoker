// The newcomer's way from no wallet to a seat, in a browser.
// `--fork` (npm run adiri:newcomer:fork) builds its own site on an anvil fork of Adiri and audits the chain afterwards.
// `--site <origin> --api <origin> --return-to <address>` drives the same steps against a running site on the real chain.
import { privateKeyToAccount } from "viem/accounts";
import type { Hex, PublicClient } from "viem";
import type { Browser } from "@playwright/test";
import { createReadClient } from "../src/client.js";
import { loadTestKey } from "../src/key.js";
import { rpcUrlFor, type Mode } from "../src/mode.js";
import { ADIRI } from "../src/network.js";
import { RATE_LIMIT_PER_SECOND } from "../src/rate.js";
import { RESULTS_ROOT, type Entry, type TxRecord } from "../src/results.js";
import { makeActor, RunLog } from "../src/table/chain.js";
import { sweepBack } from "../src/table/fund.js";
import { addressOf, allSecrets, generateRunKeys, redactAll, type RunKeys } from "../src/table/keys.js";
import { writeResults } from "../src/table/tableResults.js";
import { stopAtClose, stopChild } from "../src/table/browser/children.js";
import { WEB_ORIGIN } from "../src/table/browser/env.js";
import { allRecords, settleWallets, waitForRelayerIdle } from "../src/table/browser/finish.js";
import { HandWatcher } from "../src/table/browser/handWatch.js";
import { launchChrome, watchPage } from "../src/table/browser/launch.js";
import type { Player } from "../src/table/browser/player.js";
import { handNumberOf } from "../src/table/browser/snapshot.js";
import { parseNewcomerArgs, type NewcomerArgs } from "../src/table/browser/newcomer/args.js";
import { openNewcomer, openPage, type Ctx, type TableInfo } from "../src/table/browser/newcomer/context.js";
import { runSteps } from "../src/table/browser/newcomer/flow.js";
import { auditFork } from "../src/table/browser/newcomer/forkAudit.js";
import { startForkStack, tableInfos, type ForkChain, type Stack } from "../src/table/browser/newcomer/forkStack.js";
import { hostedSite } from "../src/table/browser/newcomer/hosted.js";
import { LayoutLog } from "../src/table/browser/newcomer/layoutLog.js";
import { WalletChains } from "../src/table/browser/newcomer/walletChain.js";

/** A newcomer's wallet starts here: any chain that is not Adiri. */
const OTHER_CHAIN_ID = 1;

const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Everything a run has to close or record, filled as it goes. */
interface Run {
  startedAt: string;
  stack: Stack;
  log: RunLog;
  keys?: RunKeys;
  chain?: ForkChain;
  browser?: Browser;
  newcomer?: Player;
  watcher?: HandWatcher;
  oks: string[];
  records: TxRecord[];
  layout: LayoutLog;
  auditProblems: number | null;
}

interface Site {
  mode: Mode;
  site: string;
  apiBase: string;
  client: PublicClient;
  tables: TableInfo[];
  claimWei: bigint;
  newcomerKey: Hex;
  probeKey: Hex;
}

async function forkSite(run: Run): Promise<Site> {
  const chain = await startForkStack(run.stack, print);
  run.chain = chain;
  run.keys = chain.keys;
  run.log = chain.log;
  return {
    mode: "fork", site: WEB_ORIGIN, apiBase: "", client: chain.operator.signer.publicClient, tables: tableInfos(chain), claimWei: chain.claimWei,
    newcomerKey: chain.roles.newcomer, probeKey: chain.roles.probe,
  };
}

async function realSite(run: Run, args: Extract<NewcomerArgs, { mode: "hosted" }>): Promise<Site> {
  const client = createReadClient("real");
  const { tables, claimWei } = await hostedSite(args.api, client);
  run.keys = generateRunKeys(2);
  print(`Run ${run.keys.runId}: the newcomer's key is stored outside the repo, never printed.`);
  const [newcomer, probe] = run.keys.players;
  return { mode: "real", site: args.site, apiBase: args.api, client, tables, claimWei, newcomerKey: newcomer!.wallet, probeKey: probe!.wallet };
}

async function context(run: Run, site: Site, headed: boolean): Promise<Ctx> {
  const browser = await launchChrome(headed);
  run.browser = browser;
  const account = privateKeyToAccount(site.newcomerKey);
  const chains = new WalletChains(OTHER_CHAIN_ID);
  const actor = await makeActor("newcomer", site.newcomerKey, site.mode);
  const newcomer = await openNewcomer(browser, site.mode, `new_${Date.now().toString(36).slice(-4)}`, { actor, account, chains }, run.log);
  run.newcomer = newcomer;
  const probe = async () => {
    const probeChains = new WalletChains(OTHER_CHAIN_ID);
    const wallet = { actor: await makeActor("probe", site.probeKey, site.mode), account: privateKeyToAccount(site.probeKey), chains: probeChains };
    const second = await openNewcomer(browser, site.mode, "unused", wallet, run.log);
    watchPage(second.page);
    return { page: second.page, chains: probeChains };
  };
  const ok = (line: string): void => {
    run.oks.push(line);
    print(`ok: ${line}`);
  };
  return { ...site, browser, newcomer, chains, layout: run.layout, probe, print, ok };
}

/** One spectator page per table, so every hand of the run is seen by some page. */
async function watchTables(run: Run, ctx: Ctx): Promise<Set<string>> {
  const seen = new Set<string>();
  const pages = await Promise.all(ctx.tables.map(async (t) => {
    const page = await openPage(ctx.browser, ctx.mode, { viewport: { width: 1280, height: 900 } });
    await page.goto(`${ctx.site}/table/${t.id}`);
    return page;
  }));
  run.watcher = new HandWatcher(() => Promise.all([...pages, ctx.newcomer.page].map(handNumberOf)), seen);
  run.watcher.start();
  return seen;
}

async function auditStep(run: Run, ctx: Ctx, proof: Awaited<ReturnType<typeof runSteps>>, seen: ReadonlySet<string>): Promise<void> {
  const chain = run.chain as ForkChain;
  await run.watcher?.scan();
  run.watcher?.stop();
  stopChild(run.stack.bots);
  if (run.stack.server !== undefined) await stopAtClose(run.stack.server, "open", "fork", print);
  await waitForRelayerIdle(chain.relayer);
  const failures = await settleWallets([ctx.newcomer.wallet]);
  if (failures.length > 0) throw new Error(failures.join("; "));
  const { report, input } = await auditFork({ chain, newcomer: ctx.newcomer.address, faucet: proof.faucet, claimHash: proof.claimHash, handsSeen: seen.size });
  run.records = allRecords(input, chain.log);
  run.auditProblems = report.problems.length;
  const perTable = Object.entries(report.settledByTable).map(([id, n]) => `table ${id}: ${n}`).join(", ");
  print(`Audit: ${report.hands} hands (${report.settled} settled, ${report.voided} voided; ${perTable}), ${report.transactions} transactions, ${report.problems.length} problems`);
  if (report.problems.length > 0) throw new Error(`audit: ${report.problems.length} problem(s):\n${report.problems.join("\n")}`);
  ctx.ok("11. audit from the chain alone: every hand settled, chips conserved per hand, both contracts hold exactly what they owe");
}

function failureDetail(run: Run, error: unknown): string {
  let detail = text(error);
  if (run.newcomer !== undefined) detail += `\n--- newcomer page log ---\n${run.newcomer.logs.join("\n")}`;
  for (const c of [run.stack.server, run.stack.bots, run.stack.web]) if (c !== undefined) detail += `\n--- ${c.name} output (tail) ---\n${c.tail.slice(-30).join("\n")}`;
  return detail;
}

/** Stops only the processes this run started, then returns what the run's keys still hold. */
async function close(run: Run, args: NewcomerArgs): Promise<void> {
  run.watcher?.stop();
  await run.browser?.close().catch(() => undefined);
  stopChild(run.stack.bots);
  stopChild(run.stack.server);
  stopChild(run.stack.web);
  const { keys } = run;
  if (keys !== undefined) {
    try {
      // A running site keeps its relayer and treasury: only the newcomer's own keys exist there.
      const to = args.mode === "fork" ? addressOf(loadTestKey()) : args.returnTo;
      const lines = await sweepBack(args.mode === "fork" ? "fork" : "real", keys, to, run.log, print, args.mode === "fork" ? [] : ["relayer", "treasury"]);
      print(`Returned ${lines.reduce((sum, l) => sum + l.sweptWei, 0n)} wei to ${to}.`);
    } catch (error) {
      print(`returning the run's TEL failed (run ${keys.runId}): ${redactAll(text(error), allSecrets(keys))}`);
    }
  }
  run.stack.anvil?.kill();
}

function record(run: Run, mode: Mode, failure: string | undefined): string | null {
  const { keys } = run;
  if (keys === undefined) return null;
  const conditions = mode === "fork" ? "ANVIL FORK of the Adiri RPC (not the real chain), block time 1 s; real Chrome pages; four launch tables" : `public RPC ${rpcUrlFor(mode)}; a running site`;
  const date = new Date().toISOString();
  const entry = (id: string, label: string, value: string, sampleSize: number, method: string, txs?: TxRecord[]): Entry => ({
    id, label, value, unit: "text", sampleSize: Math.max(sampleSize, 1), method, conditions, date, ...(txs !== undefined ? { txs } : {}),
  });
  const entries = [
    ...run.oks.map((line, i) => entry(`newcomer.check.${i + 1}`, "Passed check", line, 1, "browser run")),
    entry("newcomer.layout", "Layout problems", String(run.layout.problems.length), run.layout.measured.size, JSON.stringify(run.layout.problems)),
    ...(run.auditProblems === null ? [] : [entry("newcomer.audit", "Audit problems", String(run.auditProblems), 1, "chain-only audit over all tables")]),
    entry("newcomer.transactions", "Transactions of the run", String(run.records.length), run.records.length, "every transaction found on the chain", run.records),
  ];
  const file = {
    mode, suite: "newcomer", chainId: ADIRI.chainId, rpcUrl: rpcUrlFor(mode), clientVersion: "not read", startedAt: run.startedAt, finishedAt: date,
    rateLimitPerSecond: RATE_LIMIT_PER_SECOND, entries, features: {}, ...(failure !== undefined ? { failure } : {}),
  };
  return writeResults(file, allSecrets(keys), keys.runId, RESULTS_ROOT, "newcomer");
}

async function main(): Promise<number> {
  const args = parseNewcomerArgs(process.argv.slice(2));
  const mode: Mode = args.mode === "fork" ? "fork" : "real";
  const started = Date.now();
  const run: Run = { startedAt: new Date().toISOString(), stack: {}, log: new RunLog(), oks: [], records: [], layout: new LayoutLog(), auditProblems: null };
  let failure: string | undefined;
  try {
    const site = args.mode === "fork" ? await forkSite(run) : await realSite(run, args);
    const ctx = await context(run, site, args.headed);
    const seen = args.mode === "fork" ? await watchTables(run, ctx) : new Set<string>();
    const proof = await runSteps(ctx);
    if (args.mode === "fork") await auditStep(run, ctx, proof, seen);
  } catch (error) {
    failure = failureDetail(run, error);
    if (run.layout.problems.length > 0) for (const line of run.layout.report()) print(line);
  }
  await close(run, args);
  if (failure !== undefined && run.keys !== undefined) failure = redactAll(failure, allSecrets(run.keys));
  const path = record(run, mode, failure);
  if (path !== null) print(`Results written to ${path}`);
  print(`Run time ${Math.round((Date.now() - started) / 1000)} s`);
  if (failure !== undefined) {
    print(failure);
    print(`ADIRI newcomer ${mode}: FAIL`);
    return 1;
  }
  print(`ADIRI newcomer ${mode}: PASS`);
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${text(error)}\n`);
    process.exitCode = 1;
  },
);
