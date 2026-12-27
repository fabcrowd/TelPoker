// The newcomer's way from no wallet to a seat, in a browser.
// `--fork` (npm run adiri:newcomer:fork) builds its own site on an anvil fork of Adiri and audits the chain afterwards.
// `--site <origin> --api <origin> --return-to <address>` drives the same steps against a running site on the real chain.
// There the newcomer is funded from the test wallet; `--claim` makes the site's claim instead (capped per network per day).
// `--votes` also makes the votes at the bot table there: the blinds double, bots are voted in and out, a heads-up hand.
// `--recover <runId> --api <origin> --return-to <address>` gets a crashed run's TEL back; `--fail-after-sit` (fork only)
// fails a run on purpose to prove that recovery.
import { join } from "node:path";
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
import { addressOf, allSecrets, generateRunKeys, loadRunKeys, redactAll, type RunKeys } from "../src/table/keys.js";
import { lobbyOf, seatedAt } from "../src/table/browser/chainView.js";
import { writeResults } from "../src/table/tableResults.js";
import { childWatch, stopAtClose, stopChild, uncleanStopProblem } from "../src/table/browser/children.js";
import { forkNodeWarning } from "../src/table/browser/childWatch.js";
import { WEB_ORIGIN } from "../src/table/browser/env.js";
import { allRecords, settleWallets, waitForRelayerIdle } from "../src/table/browser/finish.js";
import { HandWatcher } from "../src/table/browser/handWatch.js";
import { launchChrome, watchPage } from "../src/table/browser/launch.js";
import type { Player } from "../src/table/browser/player.js";
import { handNumberOf } from "../src/table/browser/snapshot.js";
import { claimsOnSite, parseNewcomerArgs, votesOnSite, type NewcomerArgs } from "../src/table/browser/newcomer/args.js";
import { openNewcomer, openPage, type Ctx, type TableInfo } from "../src/table/browser/newcomer/context.js";
import { runSteps } from "../src/table/browser/newcomer/flow.js";
import { auditFork } from "../src/table/browser/newcomer/forkAudit.js";
import { startForkStack, tableInfos, type ForkChain, type Stack } from "../src/table/browser/newcomer/forkStack.js";
import { hostedClaim, hostedFunding, hostedTables } from "../src/table/browser/newcomer/hosted.js";
import { LayoutLog } from "../src/table/browser/newcomer/layoutLog.js";
import { DELIBERATE_FAILURE } from "../src/table/browser/newcomer/playSteps.js";
import { recover, transferCost } from "../src/table/browser/newcomer/recovery.js";
import { screenshotter } from "../src/table/browser/newcomer/shots.js";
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
  notChecked: string[];
  records: TxRecord[];
  layout: LayoutLog;
  auditProblems: number | null;
  shotsDir?: string;
  /** Hosted only, once the site's tables are known: what a recovery works with. */
  tables?: TableInfo[];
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

async function fundingWei(api: string): Promise<bigint> {
  const { wei, fromSite } = await hostedFunding(api);
  if (!fromSite) print(`The site's faucet names no amount: funding with the launch config's faucetClaimWei, ${wei} wei.`);
  return wei;
}

async function realSite(run: Run, args: Extract<NewcomerArgs, { mode: "hosted" }>): Promise<Site> {
  const client = createReadClient("real");
  run.keys = generateRunKeys(2);
  print(`Run ${run.keys.runId}: hosted run; the newcomer's key is stored outside the repo, never printed.`);
  const [tables, claimWei] = await Promise.all([hostedTables(args.api, client), args.claim ? hostedClaim(args.api) : fundingWei(args.api)]);
  run.tables = tables;
  const [newcomer, probe] = run.keys.players;
  return { mode: "real", site: args.site, apiBase: args.api, client, tables, claimWei, newcomerKey: newcomer!.wallet, probeKey: probe!.wallet };
}

async function context(run: Run, site: Site, headed: boolean, failAfterSit: boolean, makeClaim: boolean, makeVotes: boolean): Promise<Ctx> {
  run.shotsDir = join(RESULTS_ROOT, site.mode, failAfterSit ? "newcomer-recovery-shots" : "newcomer-shots");
  const shot = screenshotter(run.shotsDir, print);
  const browser = await launchChrome(headed);
  run.browser = browser;
  const account = privateKeyToAccount(site.newcomerKey);
  const chains = new WalletChains(OTHER_CHAIN_ID);
  const actor = await makeActor("newcomer", site.newcomerKey, site.mode);
  const newcomer = await openNewcomer(browser, site.mode, `new_${Date.now().toString(36).slice(-4)}`, { actor, account, chains }, run.log);
  run.newcomer = newcomer;
  const probe = async ({ phone = false }: { phone?: boolean } = {}) => {
    const probeChains = new WalletChains(OTHER_CHAIN_ID);
    const wallet = { actor: await makeActor("probe", site.probeKey, site.mode), account: privateKeyToAccount(site.probeKey), chains: probeChains };
    const second = await openNewcomer(browser, site.mode, `via_${Date.now().toString(36).slice(-4)}`, wallet, run.log, phone);
    watchPage(second.page);
    return { page: second.page, chains: probeChains, player: second };
  };
  const ok = (line: string): void => {
    run.oks.push(line);
    print(`ok: ${line}`);
  };
  return { ...site, browser, newcomer, chains, layout: run.layout, probe, print, ok, shot, failAfterSit, makeClaim, makeVotes, notChecked: run.notChecked, log: run.log };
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
  if (proof === null) throw new Error("the fork audit needs the claim transaction");
  const chain = run.chain as ForkChain;
  await run.watcher?.scan();
  run.watcher?.stop();
  childWatch.check();
  stopChild(run.stack.bots);
  const stopProblem = run.stack.server === undefined ? null : uncleanStopProblem(await stopAtClose(run.stack.server, "open", "fork", print));
  await waitForRelayerIdle(chain.relayer);
  childWatch.check();
  const failures = await settleWallets([ctx.newcomer.wallet, ...(proof.straight === null ? [] : [proof.straight.player.wallet])]);
  if (failures.length > 0) throw new Error(failures.join("; "));
  const { report, input } = await auditFork({ chain, newcomer: ctx.newcomer.address, faucet: proof.faucet, claimHashes: [proof.claimHash, ...(proof.straight === null ? [] : [proof.straight.claimHash])], others: proof.straight === null ? [] : [proof.straight.address], handsSeen: seen.size });
  run.records = allRecords(input, chain.log);
  run.auditProblems = report.problems.length;
  const perTable = Object.entries(report.settledByTable).map(([id, n]) => `table ${id}: ${n}`).join(", ");
  print(`Audit: ${report.hands} hands (${report.settled} settled, ${report.voided} voided; ${perTable}), ${report.transactions} transactions, ${report.problems.length} problems`);
  for (const note of report.notes) print(note);
  if (report.problems.length > 0) throw new Error(`audit: ${report.problems.length} problem(s):\n${report.problems.join("\n")}`);
  if (stopProblem !== null) throw new Error(stopProblem);
  ctx.ok("11. audit from the chain alone: every hand settled, chips conserved per hand, both contracts hold exactly what they owe");
}

function failureDetail(run: Run, error: unknown): string {
  let detail = text(error);
  if (run.newcomer !== undefined) detail += `\n--- newcomer page log ---\n${run.newcomer.logs.join("\n")}`;
  for (const c of [run.stack.server, run.stack.bots, run.stack.web]) if (c !== undefined) detail += `\n--- ${c.name} output (tail) ---\n${c.tail.slice(-30).join("\n")}`;
  return detail;
}

const recoverCommand = (runId: string, api: string, returnTo: string): string =>
  `npm run adiri:newcomer -- --recover ${runId} --api ${api} --return-to ${returnTo}`;

/** Stops only the processes this run started, then returns what the run's keys still hold. */
async function close(run: Run, args: Extract<NewcomerArgs, { mode: "fork" | "hosted" }>): Promise<void> {
  run.watcher?.stop();
  await run.browser?.close().catch(() => undefined);
  stopChild(run.stack.bots);
  stopChild(run.stack.server);
  stopChild(run.stack.web);
  const { keys, tables } = run;
  if (args.mode === "hosted") {
    // With nothing to do after a clean run but send the rest; after a failed one, the seat and the lobby balance first.
    if (keys !== undefined && tables !== undefined) {
      const clean = await recover({ mode: "real", keys, wallets: [...keys.players.keys()], tables, returnTo: args.returnTo, log: run.log, print });
      if (!clean) print(`TEL may be left behind. Recover it with: ${recoverCommand(keys.runId, args.api, args.returnTo)}`);
    }
  } else if (keys !== undefined) {
    try {
      const to = addressOf(loadTestKey());
      const lines = await sweepBack("fork", keys, to, run.log, print);
      print(`Returned ${lines.reduce((sum, l) => sum + l.sweptWei, 0n)} wei to ${to}.`);
    } catch (error) {
      print(`returning the run's TEL failed (run ${keys.runId}): ${redactAll(text(error), allSecrets(keys))}`);
    }
  }
  if (run.stack.anvil !== undefined) childWatch.stopping(run.stack.anvil);
  run.stack.anvil?.kill();
}

/** `--fail-after-sit`: the run is seated and has failed. Recover as a hosted run would, then look at the chain. */
async function proveRecovery(run: Run, ctx: Ctx): Promise<void> {
  const chain = run.chain as ForkChain;
  const owner = ctx.newcomer.address;
  const quiet = [];
  for (const table of ctx.tables) if ((await seatedAt(table.reader, owner)).seated) quiet.push(table);
  const table = quiet[0];
  if (table === undefined) throw new Error("the newcomer is not seated: there is nothing to prove");
  print(`failed on purpose with the newcomer seated at table ${table.id}; recovering`);
  run.watcher?.stop();
  await run.browser?.close().catch(() => undefined);
  const funding = addressOf(loadTestKey());
  const before = await ctx.client.getBalance({ address: funding });
  // Players 0 and the second wallet: what a hosted run would hold.
  const second = chain.keys.players.length - 1;
  if (!(await recover({ mode: "fork", keys: chain.keys, wallets: [0, second], tables: ctx.tables, returnTo: funding, log: run.log, print }))) {
    throw new Error("the recovery left something behind");
  }
  for (const t of ctx.tables) if ((await seatedAt(t.reader, owner)).seated) throw new Error(`still seated at table ${t.id}`);
  const lobby = await lobbyOf(table.reader, owner);
  const wallet = await ctx.client.getBalance({ address: owner });
  const dust = await transferCost(await makeActor("newcomer", chain.roles.newcomer, "fork"));
  const returned = (await ctx.client.getBalance({ address: funding })) - before;
  if (lobby !== 0n) throw new Error(`PlayerVault still holds ${lobby} wei for the newcomer`);
  if (wallet > dust) throw new Error(`the newcomer's wallet still holds ${wallet} wei`);
  if (returned <= 0n) throw new Error("the funding wallet received nothing");
  ctx.ok(`recovery: left table ${table.id}, PlayerVault holds 0 for the newcomer, its wallet holds ${wallet} wei (under one transfer's ${dust}), ${returned} wei back in the funding wallet`);
}

function record(run: Run, mode: Mode, suite: string, failure: string | undefined): string | null {
  const { keys } = run;
  if (keys === undefined) return null;
  const conditions = mode === "fork" ? "ANVIL FORK of the Adiri RPC (not the real chain), block time 1 s; real Chrome pages; the launch config's tables" : `public RPC ${rpcUrlFor(mode)}; a running site`;
  const date = new Date().toISOString();
  const entry = (id: string, label: string, value: string, sampleSize: number, method: string, txs?: TxRecord[]): Entry => ({
    id, label, value, unit: "text", sampleSize: Math.max(sampleSize, 1), method, conditions, date, ...(txs !== undefined ? { txs } : {}),
  });
  const entries = [
    ...run.oks.map((line, i) => entry(`newcomer.check.${i + 1}`, "Passed check", line, 1, "browser run")),
    entry("newcomer.layout", "Layout problems", String(run.layout.problems.length), run.layout.measured.size, JSON.stringify(run.layout.problems)),
    ...(mode === "fork" ? [] : [entry("newcomer.notChecked", "Checks not made", String(run.notChecked.length), 1, JSON.stringify(run.notChecked))]),
    ...(run.auditProblems === null ? [] : [entry("newcomer.audit", "Audit problems", String(run.auditProblems), 1, "chain-only audit over all tables")]),
    entry("newcomer.transactions", "Transactions of the run", String(run.records.length), run.records.length, "every transaction found on the chain", run.records),
  ];
  const file = {
    mode, suite, chainId: ADIRI.chainId, rpcUrl: rpcUrlFor(mode), clientVersion: "not read", startedAt: run.startedAt, finishedAt: date,
    rateLimitPerSecond: RATE_LIMIT_PER_SECOND, entries, features: {}, ...(failure !== undefined ? { failure } : {}),
  };
  return writeResults(file, allSecrets(keys), keys.runId, RESULTS_ROOT, suite);
}

async function recoverRun(args: Extract<NewcomerArgs, { mode: "recover" }>): Promise<number> {
  const keys = loadRunKeys(args.runId);
  print(`Recovery of hosted run ${args.runId}`);
  const tables = await hostedTables(args.api, createReadClient("real"));
  const clean = await recover({ mode: "real", keys, wallets: [...keys.players.keys()], tables, returnTo: args.returnTo, log: new RunLog(), print });
  print(`ADIRI newcomer recover: ${clean ? "COMPLETE" : "INCOMPLETE"}`);
  return clean ? 0 : 1;
}

async function main(): Promise<number> {
  const args = parseNewcomerArgs(process.argv.slice(2));
  if (args.mode === "recover") return recoverRun(args);
  const failAfterSit = args.mode === "fork" && args.failAfterSit;
  const label = failAfterSit ? "fork recovery" : args.mode === "fork" ? "fork" : "real";
  let recovered = false;
  const mode: Mode = args.mode === "fork" ? "fork" : "real";
  const started = Date.now();
  const run: Run = { startedAt: new Date().toISOString(), stack: {}, log: new RunLog(), oks: [], notChecked: [], records: [], layout: new LayoutLog(), auditProblems: null };
  let failure: string | undefined;
  const nodeWarning = args.mode === "fork" ? forkNodeWarning(process.platform, process.version) : null;
  if (nodeWarning !== null) print(nodeWarning);
  try {
    await childWatch.guard(async () => {
      const site = args.mode === "fork" ? await forkSite(run) : await realSite(run, args);
      // A raced promise does not stop the loser: once a child has died these steps run on beside the close, so each step
      // that starts a browser or sends a transaction checks first.
      childWatch.check();
      const ctx = await context(run, site, args.headed, failAfterSit, claimsOnSite(args), votesOnSite(args));
      childWatch.check();
      const seen = args.mode === "fork" ? await watchTables(run, ctx) : new Set<string>();
      try {
        childWatch.check();
        const proof = await runSteps(ctx);
        if (failAfterSit) throw new Error("the run passed, although it was told to fail");
        if (args.mode === "fork") await auditStep(run, ctx, proof, seen);
      } catch (error) {
        if (!failAfterSit || text(error) !== DELIBERATE_FAILURE) throw error;
        childWatch.check();
        await proveRecovery(run, ctx);
        recovered = true;
      }
    });
  } catch (error) {
    failure = failureDetail(run, error);
    if (run.layout.problems.length > 0) for (const line of run.layout.report()) print(line);
  }
  await close(run, args);
  failure = childWatch.withDeath(failure);
  if (failure !== undefined && run.keys !== undefined) failure = redactAll(failure, allSecrets(run.keys));
  const path = record(run, mode, failAfterSit ? "newcomer-recovery" : "newcomer", failure);
  if (path !== null) print(`Results written to ${path}`);
  if (run.shotsDir !== undefined) print(`Screenshots in ${run.shotsDir}`);
  print(`Run time ${Math.round((Date.now() - started) / 1000)} s`);
  const failed = failure !== undefined || (failAfterSit && !recovered);
  if (failed) print(failure ?? "the recovery was not proven");
  for (const line of run.notChecked) print(`not checked in this run: ${line}`);
  if (failed) {
    print(`ADIRI newcomer ${label}: FAIL`);
    return 1;
  }
  const skipped = run.notChecked.length;
  print(`ADIRI newcomer ${label}: PASS${skipped === 0 ? "" : ` with ${skipped} check(s) not made`}`);
  return 0;
}

function end(code: number): void {
  process.exitCode = code;
  // Steps abandoned after a child's death may still open browsers or timers that keep the process alive.
  if (childWatch.failed) process.stdout.write("", () => process.exit(code));
}

main().then(end, (error: unknown) => {
  process.stderr.write(`${text(error)}\n`);
  end(1);
});
