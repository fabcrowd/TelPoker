import { existsSync, rmSync } from "node:fs";
import type { ChildProcess } from "node:child_process";
import { formatEther, type Address } from "viem";
import { createReadClient } from "../src/client.js";
import { loadTestKey } from "../src/key.js";
import { rpcUrlFor, type Mode } from "../src/mode.js";
import { ADIRI } from "../src/network.js";
import { RESULTS_ROOT, type Entry } from "../src/results.js";
import { forgeBuild, startFork } from "../src/table/anvil.js";
import { takeSnapshot } from "../src/table/auditFetch.js";
import type { AuditReport, ChainLog } from "../src/table/auditTypes.js";
import { send } from "../src/table/chain.js";
import { BIG_BLIND_WEI, GAS, PLAYER_DEPOSIT_WEI, REBUY_WEI } from "../src/table/config.js";
import { judgedVoids } from "../src/table/deployFile.js";
import { claimHandFees } from "../src/table/driverMoney.js";
import { sweepBack, type SweepLine } from "../src/table/fund.js";
import { addressOf, allSecrets, redactAll } from "../src/table/keys.js";
import { prepareChain, type PartialRun, type PreparedChain } from "../src/table/session.js";
import { depositShortfall, prepareResume, withdrawBotLobbies } from "../src/table/resume.js";
import { lobbyOf } from "../src/table/browser/chainView.js";
import { buildResults, writeResults } from "../src/table/tableResults.js";
import { together } from "../src/table/together.js";
import { verifyRecordedTransactions } from "../src/table/verifyReal.js";
import { buildShared, buildWeb, childWatch, startServer, startWeb, stopAtClose, stopChild, uncleanStopProblem, waitForHttp, type Child } from "../src/table/browser/children.js";
import { forkNodeWarning } from "../src/table/browser/childWatch.js";
import { API_ORIGIN, HAND_GAP_SECONDS, PLAYER_COUNTRIES, TABLE_ID, WEB_ORIGIN } from "../src/table/browser/env.js";
import { allRecords, auditFromChain, claimedFeesFromChain, claimLeftoverFees, extraEntries, perHandCounts, sessionSpeed, settleWallets, summarizeLatency, sweepLeftoverRake, waitForRelayerIdle } from "../src/table/browser/finish.js";
import { Film, FILM_VIEWPORT } from "../src/table/browser/film.js";
import { layoutFails } from "../src/table/browser/layoutGeometry.js";
import { Chatter } from "../src/table/browser/chatter.js";
import { proveEarlierSeat, stageEarlierSeat, type EarlierStage } from "../src/table/browser/earlierSeat.js";
import { FakeOutsider, guestRemoval, type GuestAbsence } from "../src/table/browser/guest.js";
import { PHONE_BOT_INDEX, press } from "../src/table/browser/phone.js";
import type { Player } from "../src/table/browser/player.js";
import { launchBrowsers, type Browsers } from "../src/table/browser/launch.js";
import { addTel, renewSessionKeyIfAsked, signInAndClaim, sitDown } from "../src/table/browser/onboard.js";
import { Orchestrator } from "../src/table/browser/orchestrator.js";
import { closeFailure, sweepDecision, type Leftover } from "../src/table/failureClose.js";
import { readState } from "../src/table/rescueRun.js";
import { botsLeave, closeSeatsAfterFailure, discoverOutsiders, FAILURE_CLOSE_WAIT_MS, graceForOutsiders, outsideSeats, outsidersSince, remainingLobbies, removeOutsideSeats, seatsOutOfHand, waitForNoHand } from "../src/table/browser/playClose.js";
import { HAND_END_WAIT_MS, PLAY_BOTS, playDatabaseUrl, WAIT_FOR_FUNDS_MS, parsePlayArgs, playStopFile, resultStem, stopFileNotice, stopReason, type PlayOptions, type StopReason } from "../src/table/browser/playOptions.js";
import { mulberry } from "../src/table/browser/policy.js";
import { newStats, type RunEnv } from "../src/table/browser/runTypes.js";
import { Shots } from "../src/table/browser/shots.js";
import { speedEntries, speedLines } from "../src/table/browser/speed.js";
import { bigBlindOf, startBlindsVote, waitForBar } from "../src/table/browser/voteSteps.js";
import { chainWaitMs } from "../src/table/browser/waits.js";

const BOT_BUY_IN_WEI = REBUY_WEI;
const POLL_STOP_MS = 250;
const VOTE_WAIT_MS = 15_000;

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
  // --guest-idles (fork only): like --guest-stays, but the guest stops acting after one hand and the server must remove its seat.
  // --guest-closes (fork only): the same, but the guest closes its page between hands.
  const absence: GuestAbsence | undefined = args.includes("--guest-idles") ? "idles" : args.includes("--guest-closes") ? "closes" : undefined;
  const opts: PlayOptions = parsePlayArgs(absence !== undefined ? [...args, "--guest-stays"] : args);
  const { mode } = opts;
  const partial: PartialRun = {};
  const stats = newStats();
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const seed = Math.floor(Math.random() * 2 ** 31);
  const rng = mulberry(seed);
  let signalled = false;
  process.on("SIGINT", () => {
    signalled = true;
    // A console Ctrl+C reaches anvil too, which shares this console and ends: that is not a death the watch should report.
    if (anvil !== undefined) childWatch.stopping(anvil);
    print("Stop requested (Ctrl+C): closing the table.");
  });
  const stopFile = playStopFile(mode);
  const staleStop = stopFileNotice(existsSync(stopFile), stopFile);
  rmSync(stopFile, { force: true });
  if (staleStop !== null) print(staleStop);
  const nodeWarning = mode === "fork" ? forkNodeWarning(process.platform, process.version) : null;
  if (nodeWarning !== null) print(nodeWarning);
  const sessionId = startedAt.replace(/[:.]/g, "-");
  const stem = resultStem(opts, sessionId);
  let relayerNonceAtStart: number | undefined;
  let anvil: ChildProcess | undefined;
  let server: Child | undefined;
  let web: Child | undefined;
  let browsers: Browsers | undefined;
  let prepared: PreparedChain | undefined;
  let guest: FakeOutsider | undefined;
  let shots: Shots | undefined;
  let film: Film | undefined;
  let report: AuditReport | undefined;
  let failure: string | undefined;
  let records: ReturnType<typeof allRecords> | undefined;
  let extra: Entry[] = [];
  let auditLogs: ChainLog[] | undefined;
  let sweeps: SweepLine[] = [];
  let outsiderAddresses: Address[] = [];
  let reason: StopReason | "guest-done" | null = null;
  try {
    await childWatch.guard(async () => {
      const earlierVaults = opts.earlier === undefined ? [] : [opts.earlier.vault];
      if (opts.earlier !== undefined) print(`Earlier vault: ${opts.earlier.vault} (run ${opts.earlier.runId}) is listed on the page so its owners can still withdraw.`);
      // The chain side and the web build need nothing of each other, so they run at the same time.
      const readyChain = async (): Promise<PreparedChain> => {
        await forgeBuild();
        if (mode === "fork") {
          anvil = await startFork();
          childWatch.add({ name: "anvil fork", proc: anvil, tail: [] });
        }
        if (opts.resume === undefined) return (prepared = await prepareChain(mode, PLAY_BOTS, print, partial, { waitForFundsMs: WAIT_FOR_FUNDS_MS }));
        const resumed = await prepareResume({ mode, runId: opts.resume, playerCount: PLAY_BOTS, waitForFundsMs: WAIT_FOR_FUNDS_MS, print }, partial);
        relayerNonceAtStart = resumed.relayerNonceAtStart;
        print(`Resumed run ${opts.resume} as session ${sessionId}: no deployment, no new keys.`);
        return (prepared = resumed);
      };
      print("building");
      // With --earlier-seat the earlier contracts must exist before the web build, which inlines their vault's address.
      let stage: EarlierStage | undefined;
      const staged = readyChain().then(async (chain) => {
        if (opts.earlierSeat === true) {
          childWatch.check();
          stage = await stageEarlierSeat(chain.deployment.config, print);
          earlierVaults.push(stage.deployment.vault);
        }
        return chain;
      });
      const [chain] = await together([staged, buildShared().then(async () => {
        if (opts.earlierSeat === true) await staged;
        return buildWeb(earlierVaults);
      })]);
      const { deployment, keys } = chain;
      const client = chain.operator.signer.publicClient;
      const reader = { client, deployment };
      // A raced promise does not stop the loser: once a child has died these steps run on beside the close, so each step
      // that sends a transaction or starts a browser or a child checks first (two senders would collide on a nonce).
      childWatch.check();
      server = startServer({
        mode, rpcUrl: mode === "fork" ? rpcUrlFor(mode) : undefined, ledger: deployment.ledger, vault: deployment.vault, registry: deployment.registry,
        relayerKey: keys.relayer, tableId: TABLE_ID, handGapSeconds: HAND_GAP_SECONDS.play, databaseUrl: playDatabaseUrl(keys.runId),
      });
      web = startWeb(earlierVaults);
      await waitForHttp(`${API_ORIGIN}/api/leaderboard`, server);
      await waitForHttp(`${WEB_ORIGIN}/leaderboard`, web);
      // Without --film the fork run still measures the layout (no frames); a real run measures it only when filming.
      const measured = opts.film || mode === "fork";
      childWatch.check();
      browsers = await launchBrowsers(keys, chain.wallets, chain.log, mode, opts.headed, opts.film ? FILM_VIEWPORT : undefined, measured ? { botIndex: PHONE_BOT_INDEX } : undefined);
      shots = new Shots(mode);
      await browsers.spectator.page.goto(`${WEB_ORIGIN}/table/${TABLE_ID}`);
      for (const p of browsers.phoneSpectators) await p.page.goto(`${WEB_ORIGIN}/table/${TABLE_ID}`);
      if (measured) {
        const phoneBot = browsers.players[PHONE_BOT_INDEX] as Player;
        const phones = [...browsers.phoneSpectators, { name: `phone-${phoneBot.label}`, page: phoneBot.page }];
        film = new Film(mode, sessionId, (browsers.players[0] as Player).page, browsers.spectator.page, print, RESULTS_ROOT, opts.film, phones);
        film.start();
      }
      // Before any bot sits, so that no act clock runs while this takes its time. A fork run always has a film.
      childWatch.check();
      if (stage !== undefined && film !== undefined) await proveEarlierSeat({ stage, client, headed: opts.headed, layoutProblems: film.layoutProblems, violations: stats.violations, print });
      childWatch.check();
      await Promise.all(browsers.players.map((p, i) => signInAndClaim(p, PLAYER_COUNTRIES[i] as string)));
      // Each bot sends from its own wallet, so the bots deposit at the same time.
      await together(browsers.players.map(async (p) => {
        // A resumed table may already hold a lobby balance for the bot (an earlier session that failed before it sat): it counts.
        const need = depositShortfall(await lobbyOf(reader, p.address), PLAYER_DEPOSIT_WEI);
        childWatch.check();
        if (need > 0n) await addTel(p, need, reader);
        else print(`${p.label} already holds its deposit as a lobby balance; no new deposit`);
        if (await renewSessionKeyIfAsked(p)) print(`${p.label} renewed its session key (resumed table)`);
      }));
      const bots = browsers.players.map((p) => p.address);
      // A resumed table may already hold outside owners' lobby balances; the vault's balance must be explained by all of them.
      // This reads the table's whole history (about a minute on the real chain), so it runs before any bot sits: the server opens a hand once two players are seated, and its act clock runs.
      const own = [...bots, deployment.relayer, deployment.operator, deployment.treasury];
      // A fresh table has no early read, so the later one starts at its deployment.
      const sinceBlock = opts.resume === undefined ? deployment.deploymentBlock : await client.getBlockNumber({ cacheTime: 0 });
      const earlier = opts.resume === undefined ? [] : await discoverOutsiders(reader, own);
      // On a fresh table every bot's own seat is free. On a resumed one a seat may be taken, and two bots could then pick the same free one: they sit one by one.
      childWatch.check();
      if (opts.resume === undefined) await together(browsers.players.map((p) => sitDown(p, BOT_BUY_IN_WEI, p.index, reader)));
      else for (const p of browsers.players) {
        childWatch.check();
        await sitDown(p, BOT_BUY_IN_WEI, p.index, reader);
      }
      // An outside wallet may have made its first deposit by now, on a fresh table too: the web app and the contracts are already up, although the address is printed only below.
      // The snapshot is taken at the block this read ends at, so no deposit falls between the two.
      const snapshotBlock = await client.getBlockNumber({ cacheTime: 0 });
      const since = await outsidersSince(reader, [...own, ...earlier], sinceBlock, snapshotBlock);
      const snapshots = [await takeSnapshot(client, deployment, [...bots, ...earlier, ...since], "after buy-ins", snapshotBlock)];
      const env: RunEnv = {
        players: browsers.players, spectator: browsers.spectator.page, reader, shots, bigBlind: BIG_BLIND_WEI,
        rng, print,
        topUp: async (p, wei) => {
          childWatch.check();
          await send(chain.operator, chain.log, { kind: "fund", to: p.address, abi: [], functionName: "", args: [], gas: GAS.transfer, value: wei });
          print(`${p.label} was topped up with ${formatEther(wei)} test TEL`);
        },
        auditJudgesVoids: mode === "real",
        ...(film !== undefined ? { film } : {}),
      };
      const orch = new Orchestrator(env, stats, "calm");
      const chatter = mode === "fork" ? new Chatter(browsers.players.map((p) => p.page)) : null;
      orch.resitter.capIsFatal = false;
      print(`Play: ${WEB_ORIGIN}/table/${TABLE_ID}`);
      print(`The table stays open for ${opts.minutes} min. Stop it with Ctrl+C, or create the file ${stopFile}.`);
      if (mode === "fork") {
        // Two people: the desktop page asks, the phone page sees the question and taps No, so nothing changes on chain.
        const [asks, answers] = [(browsers.players[0] as Player).page, (browsers.players[PHONE_BOT_INDEX] as Player).page];
        childWatch.check();
        await startBlindsVote(asks);
        await answers.getByTestId("vote-no").waitFor({ state: "visible", timeout: VOTE_WAIT_MS });
        await shots.take("vote", [{ name: "asks", page: asks }, { name: "answers", page: answers }, { name: "spectator", page: browsers.spectator.page }]);
        await press(answers, answers.getByTestId("vote-no"));
        // Everybody at the table is told how it ended, for a few seconds, with the drawer closed: the pages are read at once.
        await Promise.all([asks, answers, browsers.spectator.page].map((page) => waitForBar(page, /Not passed/)));
        if ((await bigBlindOf(reader)) !== BIG_BLIND_WEI) stats.violations.push("a vote that failed changed the blinds");
        print("Votes: one page asked for higher blinds, the phone page tapped No, and the vote did not pass.");
      }
      if (opts.guest !== "none") {
        childWatch.check();
        guest = new FakeOutsider(opts.guest, reader, env.bigBlind, rng, stats.latenciesMs, print, absence);
        const g = guest;
        orch.afterTick = () => g.step();
        void g.start(opts.headed).catch((e: unknown) => {
          g.failure = `guest: ${text(e)}`;
        });
      }
      await orch.run(async () => {
        childWatch.check();
        if (server?.proc.exitCode !== null && server !== undefined) throw new Error(`the server exited with code ${server.proc.exitCode}`);
        await chatter?.step();
        if (guest?.failure !== undefined) throw new Error(guest.failure);
        if (guest?.finished === true) {
          reason = "guest-done";
          return true;
        }
        reason = stopReason({ stopFileExists: existsSync(stopFile), elapsedMs: Date.now() - started, minutes: opts.minutes, signalled });
        if (reason === null) await new Promise((r) => setTimeout(r, POLL_STOP_MS));
        return reason !== null;
      });
      print(`Closing the table (${String(reason)}).`);
      if (chatter !== null) {
        print(chatter.report());
        if (chatter.seen === 0) stats.violations.push("the seated players wrote in the chat, but no speech bubble was seen at a seat");
      }
      childWatch.check();
      await botsLeave(env, stats, orch);
      if (guest?.failure !== undefined) throw new Error(guest.failure);
      const held = await graceForOutsiders(reader, bots, opts.graceMinutes, print);
      if (held.length > 0 && !(await waitForNoHand(reader, chainWaitMs(mode, HAND_END_WAIT_MS)))) stats.violations.push("a hand was still open after the grace period and the wait for it to end");
      childWatch.check();
      const stopProblem = uncleanStopProblem(await stopAtClose(server, "open", mode, print));
      if (stopProblem !== null) stats.violations.push(stopProblem);
      await waitForRelayerIdle(chain.relayer);
      stopChild(web);
      const toRemove = await seatsOutOfHand(reader, (await outsideSeats(reader, bots)).filter((s) => !s.leaving), keys.runId, print);
      childWatch.check();
      await removeOutsideSeats(chain.relayer, chain.log, reader, toRemove, print);
      childWatch.check();
      const walletFailures = await settleWallets([...browsers.players.map((p) => p.wallet), ...(guest?.player !== undefined ? [guest.player.wallet] : [])]);
      if (walletFailures.length > 0) stats.violations.push(...walletFailures);
      const plan = {
        client, deployment, relayer: chain.relayer, wallets: browsers.players.map((p) => p.wallet), log: chain.log, stats, snapshots, before: chain.before,
        treasury: chain.treasuryAddress, startBlock: chain.startBlock, voidedHands: [], openTable: true, print,
        ...(mode === "real" ? { outsiderVoids: { ownAddresses: [...allSecrets(keys).map(addressOf), chain.operator.signer.address] } } : {}),
        ...(relayerNonceAtStart !== undefined ? { resume: { relayerNonceAtStart, judgedVoids: judgedVoids(keys.runId, mode) } } : {}),
      };
      childWatch.check();
      if (!(await sweepLeftoverRake(plan))) print("no rake was left to sweep");
      childWatch.check();
      // The relayer claims what the server left; a clean close leaves nothing unclaimed, and the claim is swept back with the relayer's balance.
      const claimedNow = await claimLeftoverFees(plan);
      if (claimedNow > 0n) print(`the relayer claimed ${claimedNow} wei of hand fees the server had left`);
      else print("no hand fees were left to claim");
      const audited = await auditFromChain(plan);
      report = audited.report;
      auditLogs = audited.input.logs;
      records = allRecords(audited.input, chain.log);
      outsiderAddresses = audited.input.addresses.outsiders ?? [];
      const lobbies = await remainingLobbies(reader, outsiderAddresses, print);
      if (opts.guest === "stays") {
        const g = lobbies.find((l) => l.owner.toLowerCase() === guest?.address.toLowerCase());
        if (g === undefined || g.lobby === 0n) stats.violations.push("the guest stayed seated, but its stack was not found in its lobby balance after removeSeat");
        if (absence !== undefined) {
          const removal = guestRemoval(audited.input, guest?.address ?? "", guest?.closedAt ?? null);
          if (removal.line !== "") print(removal.line);
          stats.violations.push(...removal.problems);
          const wanted = PLAYER_DEPOSIT_WEI - REBUY_WEI + removal.paid;
          if (g?.lobby !== wanted) stats.violations.push(`the removed guest's lobby balance is ${String(g?.lobby)} wei, expected ${wanted}`);
          else print(`the removed guest's lobby balance is ${wanted} wei: its deposit less its buy-in, plus the stack removeSeat paid`);
        }
        if (absence === "idles") {
          print(`idle guest's page: removal notice ${guest?.sawNotice === true ? "shown" : "NOT shown"}, seat ${guest?.sawSeatFree === true ? "shown as free" : "NOT shown as free"}`);
          if (guest?.sawNotice !== true || guest.sawSeatFree !== true) stats.violations.push("the idle guest's page did not show the removal");
        } else if (absence === undefined && toRemove.length === 0) stats.violations.push("the guest stayed seated, but removeSeat had no seat to remove");
      }
      extra = [
        ...extraEntries({
          conditions: mode === "fork" ? "ANVIL FORK of the Adiri RPC (not the real chain), block time 1 s; real Chrome pages; open table" : `public RPC ${rpcUrlFor(mode)}; real Chrome pages; open table`,
          stats, latency: summarizeLatency(stats.latenciesMs), perHand: perHandCounts(report), shots: shots.files().length, hands: report.summary.hands,
          feesClaimedWei: await claimedFeesFromChain(client, deployment),
        }),
        {
          id: "table.play.session", label: "Open-table session", value: sessionId, unit: "id", sampleSize: 1,
          method: opts.resume === undefined ? "a fresh deployment" : `resumed run ${opts.resume} on its existing deployment; the audit read the whole history from the deployment block`,
          conditions: `session ${sessionId}`, date: new Date().toISOString(),
        },
        {
          id: "table.play.outsiders", label: "Outside owners found in the vault's logs", value: JSON.stringify(lobbies.map((l) => ({ owner: l.owner, lobbyWei: String(l.lobby) }))), unit: "json",
          sampleSize: Math.max(lobbies.length, 1), method: "Deposited events not from the run's own wallets; lobby balance left at the end", conditions: `stopped by ${String(reason)}`, date: new Date().toISOString(),
        },
      ];
      for (const note of report.notes ?? []) print(note);
      print(`Audit summary: ${report.summary.hands} hands (${report.summary.settled} settled, ${report.summary.voided} voided), ${report.summary.transactions} transactions, ${outsiderAddresses.length} outside owner(s).`);
      print(`Pages: ${stats.handsSeen.size} hands seen, ${stats.resultsSeen.size} results on every page, deck checks ok ${stats.deckChecksOk} bad ${stats.deckChecksBad}.`);
      const problems = [...report.problems, ...stats.violations];
      if (opts.guest !== "none" && outsiderAddresses.length === 0) problems.push("the guest deposited, but the audit found no outside owner");
      if (stats.resultsSeen.size > 0 && stats.deckChecksOk === 0) problems.push("no Verify deck check was ok");
      if (problems.length > 0) failure = `${problems.length} problem(s):\n${problems.join("\n")}`;
    });
  } catch (error) {
    failure = text(error);
    for (const p of [...(browsers?.players ?? []), ...(guest?.player !== undefined ? [guest.player] : [])]) failure += `\n--- ${p.label} page log ---\n${p.logs.join("\n")}`;
    for (const c of [server, web]) if (c !== undefined) failure += `\n--- ${c.name} output (tail) ---\n${c.tail.slice(-40).join("\n")}`;
    if (stats.violations.length > 0) failure += `\n--- violations ---\n${stats.violations.join("\n")}`;
  }
  await film?.stop();
  await guest?.close();
  await browsers?.closeAll();
  stopChild(web);
  stopChild(server);
  const keys = prepared?.keys ?? partial.keys;
  if (keys !== undefined) {
    failure = failure === undefined ? undefined : redactAll(failure, allSecrets(keys));
    const log = prepared?.log ?? partial.log;
    const redact = (t: string): string => redactAll(t, allSecrets(keys));
    // Order: free every seat while the relayer has gas, then withdraw the bots' lobby balances, then sweep back. The relayer is never swept with a seat occupied.
    let seatsLeft: number | null = 0;
    if (prepared !== undefined) {
      const closeReader = { client: prepared.operator.signer.publicClient, deployment: prepared.deployment };
      try {
        if (failure !== undefined) seatsLeft = await closeSeatsAfterFailure(prepared.relayer, prepared.log, closeReader, print, redact, chainWaitMs(mode, FAILURE_CLOSE_WAIT_MS));
        else {
          // A clean run must end with every seat empty: a seat still held at close, or an unreadable seat list, fails it.
          const held = (await outsideSeats(closeReader, [])).map((s) => s.seat);
          seatsLeft = held.length;
          failure = closeFailure(held) ?? undefined;
        }
      } catch (error) {
        print(`reading the seats failed: ${redact(text(error))}`);
        seatsLeft = null;
        failure ??= closeFailure(null) ?? undefined;
      }
    }
    if (failure !== undefined && prepared !== undefined) {
      try {
        await withdrawBotLobbies(prepared.wallets, prepared.deployment, prepared.log, print, allSecrets(keys));
      } catch (error) {
        print(`withdrawing the bots' lobby balances failed: ${redact(text(error))}`);
      }
    }
    const decision = sweepDecision(seatsLeft, keys.runId, mode);
    if (failure !== undefined && decision.sweepRelayer && prepared !== undefined) {
      // The success path claimed after the server stopped; after a failure the relayer claims what is left before it is swept back.
      try {
        await waitForRelayerIdle(prepared.relayer);
        await prepared.relayer.rig.resync();
        const claimed = await claimHandFees({ deployment: prepared.deployment, relayer: prepared.relayer, players: [], log: prepared.log, client: prepared.operator.signer.publicClient, chainId: ADIRI.chainId, print });
        if (claimed > 0n) print(`the relayer claimed ${claimed} wei of hand fees before the sweep-back`);
      } catch (error) {
        print(`claiming the hand fees failed: ${redact(text(error))}`);
      }
    }
    if (decision.reason !== null) print(`The relayer is not swept back: ${decision.reason}. Finish with: ${String(decision.rescueCommand)}`);
    // With every seat free, rake, hand fees or a lobby balance can still be in the contracts. Read after the claim above.
    else if (failure !== undefined && prepared !== undefined) {
      let leftover: Leftover | null = null;
      try {
        const runKeys = keys.players.map((p, i) => ({ label: `player${i}`, address: addressOf(p.wallet) }));
        const state = await readState({ client: prepared.operator.signer.publicClient, deployment: prepared.deployment }, runKeys, mode);
        leftover = { unsweptRake: state.unswept, unclaimedFees: state.unclaimedFees, lobby: state.keys.reduce((a, k) => a + k.lobby, 0n) };
      } catch (error) {
        print(`reading what is left in the contracts failed: ${redact(text(error))}`);
      }
      const { rescueCommand } = sweepDecision(seatsLeft, keys.runId, mode, leftover);
      if (rescueCommand !== null) {
        const what = leftover === null ? "TEL may still be in the contracts" : `Still in the contracts: ${leftover.unsweptRake} wei of rake, ${leftover.unclaimedFees} wei of hand fees, ${leftover.lobby} wei in the bots' lobby balances`;
        print(`${what}. Recover with: ${rescueCommand}`);
      }
    }
    try {
      if (log !== undefined) sweeps = await sweepBack(mode, keys, addressOf(loadTestKey()), log, print, decision.skip);
      print(`Swept back ${sweeps.reduce((a, s) => a + s.sweptWei, 0n)} wei.`);
    } catch (error) {
      print(`sweep-back failed: ${redactAll(text(error), allSecrets(keys))}`);
    }
  }
  // After the audit and the close: on the fork a layout problem fails the run; on the real chain it is only reported (Film.stop printed it).
  if (film !== undefined && mode === "fork" && layoutFails(film.layoutProblems.length)) {
    failure = `${failure === undefined ? "" : `${failure}\n`}layout problems: ${film.layoutProblems.length} (see ${film.layoutFile})`;
  }
  failure = childWatch.withDeath(failure);
  const speed = await sessionSpeed({
    mode, logs: auditLogs, server: server?.timings ?? [],
    reader: prepared === undefined ? undefined : { client: prepared.operator.signer.publicClient, deployment: prepared.deployment },
    // A resumed table's earlier hands belong to the earlier sessions.
    ...(relayerNonceAtStart !== undefined && prepared !== undefined ? { fromBlock: prepared.startBlock } : {}),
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
      const addrs = [testAddress, prepared.deployment.relayer, prepared.deployment.treasury, ...(browsers?.players ?? []).map((p) => p.address), ...outsiderAddresses];
      const candidate = writeResults({ ...full, failure: "not verified yet" }, secrets, keys.runId, RESULTS_ROOT, stem);
      const verified = await verifyRecordedTransactions(createReadClient("real"), candidate, addrs);
      print(`Verify: ${verified.checked} transactions re-read from the real RPC.`);
      if (verified.problems.length > 0) failure = `verify failed:\n${verified.problems.join("\n")}`;
      else rmSync(candidate, { force: true });
    }
    print(`Results written to ${writeResults(failure === undefined ? full : { ...full, failure }, secrets, keys.runId, RESULTS_ROOT, stem)}`);
  }
  if (anvil !== undefined) childWatch.stopping(anvil);
  anvil?.kill();
  print(`Run time ${Math.round((Date.now() - started) / 1000)} s`);
  if (failure !== undefined) {
    print(failure);
    print(`ADIRI table play ${mode}: FAIL`);
    return 1;
  }
  print(`ADIRI table play ${mode}: PASS`);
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
