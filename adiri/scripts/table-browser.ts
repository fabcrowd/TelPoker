import { rmSync } from "node:fs";
import type { ChildProcess } from "node:child_process";
import { createReadClient } from "../src/client.js";
import { loadTestKey } from "../src/key.js";
import { rpcUrlFor, type Mode } from "../src/mode.js";
import { RESULTS_ROOT } from "../src/results.js";
import { ADIRI } from "../src/network.js";
import { forgeBuild, startFork } from "../src/table/anvil.js";
import type { AuditReport, ChainLog } from "../src/table/auditTypes.js";
import { takeSnapshot } from "../src/table/auditFetch.js";
import { formatEther } from "viem";
import { send } from "../src/table/chain.js";
import { BIG_BLIND_WEI, GAS, INITIAL_BUY_INS_WEI, PLAYER_COUNT, PLAYER_DEPOSIT_WEI } from "../src/table/config.js";
import { sweepBack, type SweepLine } from "../src/table/fund.js";
import { addressOf, allSecrets, redactAll } from "../src/table/keys.js";
import { prepareChain, type PartialRun, type PreparedChain } from "../src/table/session.js";
import { buildResults, writeResults } from "../src/table/tableResults.js";
import { together } from "../src/table/together.js";
import { verifyRecordedTransactions } from "../src/table/verifyReal.js";
import { buildShared, buildWeb, startServer, startWeb, stopAtClose, stopChild, waitForHttp, type Child } from "../src/table/browser/children.js";
import { API_ORIGIN, HAND_GAP_SECONDS, PLAYER_COUNTRIES, TABLE_ID, WEB_ORIGIN } from "../src/table/browser/env.js";
import { allRecords, auditFromChain, claimedFeesFromChain, claimLeftoverFees, extraEntries, perHandCounts, sessionSpeed, summarizeLatency, settleWallets, sweepLeftoverRake, waitForRelayerIdle } from "../src/table/browser/finish.js";
import { Film, FILM_VIEWPORT } from "../src/table/browser/film.js";
import { layoutFails } from "../src/table/browser/layoutGeometry.js";
import { launchBrowsers, type Browsers } from "../src/table/browser/launch.js";
import { PHONE_SPECTATOR } from "../src/table/browser/phone.js";
import type { Player } from "../src/table/browser/player.js";
import { addTel, signInAndClaim, sitDown } from "../src/table/browser/onboard.js";
import { playAndEnd } from "../src/table/browser/play.js";
import { mulberry } from "../src/table/browser/policy.js";
import { newStats, type RunEnv } from "../src/table/browser/runTypes.js";
import { Shots } from "../src/table/browser/shots.js";
import { speedEntries, speedLines } from "../src/table/browser/speed.js";

/** The results file is table.json (or table.<runId>.failed.json). */
const RESULT_STEM = "table";

const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));

async function clientVersion(mode: Mode): Promise<string> {
  try {
    return String(await createReadClient(mode).request({ method: "web3_clientVersion" } as never));
  } catch {
    return "unknown";
  }
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const mode: Mode = args.includes("real") ? "real" : "fork";
  const headed = args.includes("--headed");
  const filmed = args.includes("--film");
  let film: Film | undefined;
  const partial: PartialRun = {};
  const stats = newStats();
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const seed = Math.floor(Math.random() * 2 ** 31);
  let anvil: ChildProcess | undefined;
  let server: Child | undefined;
  let web: Child | undefined;
  let browsers: Browsers | undefined;
  let prepared: PreparedChain | undefined;
  let shots: Shots | undefined;
  let report: AuditReport | undefined;
  let failure: string | undefined;
  let records: ReturnType<typeof allRecords> | undefined;
  let extra: ReturnType<typeof extraEntries> = [];
  let auditLogs: ChainLog[] | undefined;
  let sweeps: SweepLine[] = [];
  try {
    // The chain side and the web build need nothing of each other, so they run at the same time.
    const readyChain = async (): Promise<PreparedChain> => {
      await forgeBuild();
      if (mode === "fork") anvil = await startFork();
      return (prepared = await prepareChain(mode, PLAYER_COUNT, print, partial));
    };
    print("building");
    const [chain] = await together([readyChain(), buildShared().then(() => buildWeb())]);
    const { deployment, keys } = chain;
    const client = chain.operator.signer.publicClient;
    const reader = { client, deployment };
    server = startServer({
      mode, rpcUrl: mode === "fork" ? rpcUrlFor(mode) : undefined, ledger: deployment.ledger, vault: deployment.vault, registry: deployment.registry,
      relayerKey: keys.relayer, tableId: TABLE_ID, handGapSeconds: HAND_GAP_SECONDS.scripted,
    });
    web = startWeb();
    await waitForHttp(`${API_ORIGIN}/api/leaderboard`, server);
    await waitForHttp(`${WEB_ORIGIN}/leaderboard`, web);
    print(`Spectate: ${WEB_ORIGIN}/table/${TABLE_ID}`);
    // As in the open-table run: a fork run measures the layout also without --film (no frames), a real run only when filming.
    const measured = filmed || mode === "fork";
    browsers = await launchBrowsers(keys, chain.wallets, chain.log, mode, headed, filmed ? FILM_VIEWPORT : undefined, measured ? {} : undefined);
    shots = new Shots(mode);
    await browsers.spectator.page.goto(`${WEB_ORIGIN}/table/${TABLE_ID}`);
    await browsers.phoneSpectator?.goto(`${WEB_ORIGIN}/table/${TABLE_ID}`);
    if (measured) {
      const phones = browsers.phoneSpectator !== undefined ? [{ name: PHONE_SPECTATOR, page: browsers.phoneSpectator }] : [];
      film = new Film(mode, keys.runId, (browsers.players[0] as Player).page, browsers.spectator.page, print, RESULTS_ROOT, filmed, phones);
      film.start();
    }
    await Promise.all(browsers.players.map((p, i) => signInAndClaim(p, PLAYER_COUNTRIES[i] as string)));
    // Each player sends from its own wallet and has its own seat on the fresh table, so they deposit, and then sit, at the same time.
    await together(browsers.players.map((p) => addTel(p, PLAYER_DEPOSIT_WEI, reader)));
    await together(browsers.players.map((p) => sitDown(p, INITIAL_BUY_INS_WEI[p.index] as bigint, p.index, reader)));
    const addresses = browsers.players.map((p) => p.address);
    const snapshots = [await takeSnapshot(client, deployment, addresses, "after buy-ins")];
    const env: RunEnv = {
      players: browsers.players, spectator: browsers.spectator.page, reader, shots, bigBlind: BIG_BLIND_WEI,
      rng: mulberry(seed), print,
      topUp: async (p, wei) => {
        await send(chain.operator, chain.log, { kind: "fund", to: p.address, abi: [], functionName: "", args: [], gas: GAS.transfer, value: wei });
        print(`${p.label} was topped up with ${formatEther(wei)} test TEL`);
      },
      ...(film !== undefined ? { film } : {}),
    };
    const { voided } = await playAndEnd(mode, env, stats, server);
    await stopAtClose(server, "scripted", mode, print);
    await waitForRelayerIdle(chain.relayer);
    stopChild(web);
    const walletFailures = await settleWallets(browsers.players.map((p) => p.wallet));
    if (walletFailures.length > 0) stats.violations.push(...walletFailures);
    const plan = { client, deployment, relayer: chain.relayer, wallets: browsers.players.map((p) => p.wallet), log: chain.log, stats, snapshots, before: chain.before, treasury: chain.treasuryAddress, startBlock: chain.startBlock, voidedHands: voided, print };
    if (!(await sweepLeftoverRake(plan))) print("no rake was left to sweep");
    // The relayer claims what the server left; a clean close leaves nothing unclaimed, and the claim is swept back with the relayer's balance.
    const claimedNow = await claimLeftoverFees(plan);
    if (claimedNow > 0n) print(`the relayer claimed ${claimedNow} wei of hand fees the server had left`);
    else print("no hand fees were left to claim");
    const audited = await auditFromChain(plan);
    report = audited.report;
    auditLogs = audited.input.logs;
    records = allRecords(audited.input, chain.log);
    extra = extraEntries({
      conditions: mode === "fork" ? "ANVIL FORK of the Adiri RPC (not the real chain), block time 1 s; real Chrome pages" : `public RPC ${rpcUrlFor(mode)}; real Chrome pages`,
      stats, latency: summarizeLatency(stats.latenciesMs), perHand: perHandCounts(report), shots: shots.files().length, hands: report.summary.hands,
      feesClaimedWei: await claimedFeesFromChain(client, deployment),
    });
    for (const note of report.notes ?? []) print(note);
    print(`Audit summary: ${report.summary.hands} hands (${report.summary.settled} settled, ${report.summary.voided} voided), ${report.summary.transactions} transactions.`);
    print(`Pages: ${stats.handsSeen.size} hands seen, ${stats.resultsSeen.size} results on every page, deck checks ok ${stats.deckChecksOk} bad ${stats.deckChecksBad}.`);
    const problems = [...report.problems, ...stats.violations];
    if (stats.deckChecksOk < 2) problems.push(`only ${stats.deckChecksOk} Verify deck checks were ok, at least 2 are required`);
    if (problems.length > 0) failure = `${problems.length} problem(s):\n${problems.join("\n")}`;
  } catch (error) {
    failure = text(error);
    for (const p of browsers?.players ?? []) failure += `\n--- ${p.label} page log ---\n${p.logs.join("\n")}`;
    for (const c of [server, web]) if (c !== undefined) failure += `\n--- ${c.name} output (tail) ---\n${c.tail.slice(-40).join("\n")}`;
    if (stats.violations.length > 0) failure += `\n--- violations ---\n${stats.violations.join("\n")}`;
  }
  await film?.stop();
  await browsers?.closeAll();
  stopChild(web);
  stopChild(server);
  const keys = prepared?.keys ?? partial.keys;
  if (keys !== undefined) {
    failure = failure === undefined ? undefined : redactAll(failure, allSecrets(keys));
    const log = prepared?.log ?? partial.log;
    try {
      if (log !== undefined) sweeps = await sweepBack(mode, keys, addressOf(loadTestKey()), log, print);
      print(`Swept back ${sweeps.reduce((a, s) => a + s.sweptWei, 0n)} wei.`);
    } catch (error) {
      print(`sweep-back failed: ${redactAll(text(error), allSecrets(keys))}`);
    }
  }
  // As in the open-table run: on the fork a layout problem fails the run; on the real chain it is only reported.
  if (film !== undefined && mode === "fork" && layoutFails(film.layoutProblems.length)) {
    failure = `${failure === undefined ? "" : `${failure}\n`}layout problems: ${film.layoutProblems.length} (see ${film.layoutFile})`;
  }
  const speed = await sessionSpeed({
    mode, logs: auditLogs, server: server?.timings ?? [],
    reader: prepared === undefined ? undefined : { client: prepared.operator.signer.publicClient, deployment: prepared.deployment },
  });
  for (const line of speedLines(speed)) print(line);
  if (keys !== undefined && prepared !== undefined) {
    const testAddress = addressOf(loadTestKey());
    const file = buildResults({
      mode, chainId: ADIRI.chainId, rpcUrl: rpcUrlFor(mode), clientVersion: await clientVersion(mode), startedAt, testAddress,
      plan: prepared.plan, report, txs: prepared.log.txs, sweeps, rngSeed: seed, failure,
    });
    const entries = file.entries.map((e) => (e.id === "table.transactions" && records !== undefined ? { ...e, value: String(records.length), sampleSize: Math.max(records.length, 1), txs: records } : e));
    const full = { ...file, entries: [...entries, ...speedEntries(speed), ...extra] };
    const secrets = allSecrets(keys);
    if (mode === "real" && failure === undefined) {
      // table.json appears only after the verify step passes: the candidate is written under the per-run failed name first.
      const addrs = [testAddress, prepared.deployment.relayer, prepared.deployment.treasury, ...(browsers?.players ?? []).map((p) => p.address)];
      const candidate = writeResults({ ...full, failure: "not verified yet" }, secrets, keys.runId, RESULTS_ROOT, RESULT_STEM);
      const verified = await verifyRecordedTransactions(createReadClient("real"), candidate, addrs);
      print(`Verify: ${verified.checked} transactions re-read from the real RPC.`);
      if (verified.problems.length > 0) failure = `verify failed:\n${verified.problems.join("\n")}`;
      else rmSync(candidate, { force: true });
    }
    const path = writeResults(failure === undefined ? full : { ...full, failure }, secrets, keys.runId, RESULTS_ROOT, RESULT_STEM);
    print(`Results written to ${path}`);
  }
  anvil?.kill();
  print(`Run time ${Math.round((Date.now() - started) / 1000)} s; screenshots: ${shots?.files().length ?? 0} in ${shots?.dir ?? "-"}`);
  if (failure !== undefined) {
    print(failure);
    print(`ADIRI table ${mode}: FAIL`);
    return 1;
  }
  print(`ADIRI table ${mode}: PASS`);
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
