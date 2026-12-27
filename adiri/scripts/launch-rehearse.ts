import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BaseError, ContractFunctionRevertedError, formatEther, parseEther, type Abi, type Address, type Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { KEY_ENV_NAME } from "../src/key.js";
import { parseFlags } from "../src/launch/args.js";
import { botCount, botSlots, loadLaunchConfig, operatorNeedWei } from "../src/launch/config.js";
import { deployLaunch } from "../src/launch/deploy.js";
import { claimBySignature } from "../src/launch/directClaimRehearsal.js";
import { proveDrain, proveMove } from "../src/launch/drainRehearsal.js";
import { cleanStops, DockerStack, STACK_API_ORIGIN, STACK_WS_URL, stackSettings } from "../src/launch/dockerStack.js";
import { portOffset } from "../src/ports.js";
import { envFileText, parseEnvFile } from "../src/launch/envFile.js";
import { timedOutLine, timedOutTurns } from "../src/launch/handStory.js";
import { botKeyName, createLaunchKeys, LAUNCH_ROLES, loadLaunchKey, writeSecretFile, type HelperKeyName } from "../src/launch/keys.js";
import { forkTarget, LAUNCH_CONFIG_FILE, newForkDir, REPO_ROOT } from "../src/launch/paths.js";
import { deploymentOf, loadRecord } from "../src/launch/record.js";
import { accountPageProblems, cleanStopSeen, restartMidHand, ssrHeaderProblems, stopMidHand, type StackProof } from "../src/launch/stackProof.js";
import { forgeBuild, startFork } from "../src/table/anvil.js";
import { loadAllArtifacts } from "../src/table/artifacts.js";
import { auditRun } from "../src/table/audit.js";
import { takeSnapshot } from "../src/table/auditFetch.js";
import { forkTestClient, makeActor, RunLog, send, type Actor } from "../src/table/chain.js";
import { GAS, PLAYER_FUNDING_WEI } from "../src/table/config.js";
import { addressOf, redactAll, type RunKeys } from "../src/table/keys.js";
import { together } from "../src/table/together.js";
import type { ChainReader } from "../src/table/browser/chainView.js";
import { lobbyOf } from "../src/table/browser/chainView.js";
import { webProofProblems } from "../src/launch/webProof.js";
import { buildShared, buildWeb, startServerWith, startWeb, stopChild, stopServer, waitForHttp, type Child } from "../src/table/browser/children.js";
import { API_ORIGIN, PLAYER_COUNTRIES, SERVER_PORT, WEB_ORIGIN, WS_URL } from "../src/table/browser/env.js";
import { Film } from "../src/table/browser/film.js";
import { auditFromChain, settleWallets, waitForRelayerIdle } from "../src/table/browser/finish.js";
import { launchBrowsers, type Browsers } from "../src/table/browser/launch.js";
import { layoutFails } from "../src/table/browser/layoutGeometry.js";
import { addTel, signInAndClaim, sitDown, withdrawAll } from "../src/table/browser/onboard.js";
import { Orchestrator } from "../src/table/browser/orchestrator.js";
import { PHONE_BOT_INDEX } from "../src/table/browser/phone.js";
import { botsLeave } from "../src/table/browser/playClose.js";
import { cashTables } from "../src/table/browser/newcomer/expect.js";
import type { Player } from "../src/table/browser/player.js";
import { mulberry } from "../src/table/browser/policy.js";
import { newStats, type RunEnv } from "../src/table/browser/runTypes.js";
import { Shots } from "../src/table/browser/shots.js";

// The whole launch on an anvil fork, through the real command-line scripts: keys, funding, deployment, server env file,
// two visitors who play through the built web app, the chain audit, and the operator commands. Nothing reaches the real
// chain, and nothing under ~/.telcoinpoker is read: the fork's funding key is made here.
// By default the server and the web app are child processes. With `--stack docker` they are services of the production
// container stack (Caddy, server, web app and Postgres of infra/), the web app's pages call the API on an origin of its
// own, and the server is restarted and stopped during play.

const ADIRI_DIR = fileURLToPath(new URL("../", import.meta.url));
const MIN_HANDS = 5;
const VISITORS = 2;
const PLAY_CAP_MS = 20 * 60_000;
/** Container stack: hands that end before the restart, before the stop, and in all. */
const STACK_HANDS = { restart: 1, stop: 4, all: 6 } as const;
const FUNDER_WEI = parseEther("10");
/** What fund-bots sends to each house bot: enough to deposit two buy-ins of the first table. */
const BOT_FUND_TEL = "0.001";
/** The visitor who claims by one signature and never funds its wallet. */
const SIGNING_VISITOR = 1;
/** What the faucet holds above its one claim, for the gas of sending it. */
const FAUCET_GAS_TEL = "0.1";
const vaultAbi = (): Abi => loadAllArtifacts().PlayerVault.abi;

const print = (line: string): void => void process.stdout.write(`${line}\n`);
const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));

interface CliResult {
  code: number | null;
  output: string;
}

/** Runs one launch script the way npm does, prints its output indented and returns it. */
function cli(script: string, args: readonly string[], env: Record<string, string> = {}): Promise<CliResult> {
  print(`$ ${script} ${args.join(" ")}`);
  const child = spawn(process.execPath, ["--import", "tsx", `scripts/${script}.ts`, ...args], { cwd: ADIRI_DIR, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let output = "";
  const keep = (data: Buffer): void => void (output += data.toString("utf8"));
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      for (const line of output.split(/\r?\n/)) if (line.trim() !== "") print(`    ${line}`);
      resolve({ code, output });
    });
  });
}

/** Why the chain refuses this deposit now (the contract's error name), or null when it would accept it. Sends nothing. */
async function depositRefusal(reader: ChainReader, from: Address, wei: bigint): Promise<string | null> {
  try {
    await reader.client.simulateContract({ address: reader.deployment.vault, abi: vaultAbi(), functionName: "deposit", args: [], account: from, value: wei });
    return null;
  } catch (error) {
    const reverted = error instanceof BaseError ? error.walk((e) => e instanceof ContractFunctionRevertedError) : null;
    return reverted instanceof ContractFunctionRevertedError ? (reverted.data?.errorName ?? "unknown revert") : text(error);
  }
}

async function main(): Promise<number> {
  const started = Date.now();
  const kind = parseFlags(process.argv.slice(2), ["--stack"]).get("--stack");
  if (kind !== undefined && kind !== "docker") throw new Error("--stack takes docker; without it the server is a child process");
  const docker = kind === "docker";
  if (docker && portOffset() !== 0) throw new Error("--stack docker publishes fixed ports; run it without TP_PORT_OFFSET");
  const title = `LAUNCH rehearsal ${docker ? "docker" : "fork"}`;
  const workDir = newForkDir();
  const target = forkTarget(workDir);
  const secretDir = mkdtempSync(join(tmpdir(), "tp-launch-"));
  const envFile = join(secretDir, "server.env");
  const funderKey = generatePrivateKey();
  const visitors = Array.from({ length: VISITORS }, () => ({ wallet: generatePrivateKey(), session: generatePrivateKey() }));
  const postgresPassword = randomBytes(32).toString("hex");
  const ssrSecret = randomBytes(32).toString("hex");
  const secrets: Hex[] = [funderKey, `0x${postgresPassword}`, `0x${ssrSecret}`, ...visitors.flatMap((v) => [v.wallet, v.session])];
  const stackEnvFile = join(workDir, "stack.env");
  const problems: string[] = [];
  const outputs: string[] = [];
  const expect = (ok: boolean, what: string): void => {
    if (ok) print(`ok: ${what}`);
    else problems.push(what);
  };
  const run = async (script: string, args: readonly string[], want: { code: 0 | 1; says?: RegExp } = { code: 0 }, env: Record<string, string> = {}): Promise<string> => {
    const { code, output } = await cli(script, args, env);
    outputs.push(output);
    if (code !== want.code) throw new Error(`${script} ${args[0]} ended with code ${String(code)}, expected ${want.code}:\n${output}`);
    if (want.says !== undefined && !want.says.test(output)) throw new Error(`${script} ${args[0]} did not say ${String(want.says)}:\n${output}`);
    return output;
  };
  const fork = ["--fork", workDir];
  const stats = newStats();
  let anvil: ChildProcess | undefined;
  let server: Child | undefined;
  let stack: DockerStack | undefined;
  let web: Child | undefined;
  let browsers: Browsers | undefined;
  let film: Film | undefined;
  try {
    print("building");
    // With the container stack the web app is built into the image and runs as the stack's `web` service.
    await together([forgeBuild().then(async () => void (anvil = await startFork())), buildShared().then(() => (docker ? DockerStack.build() : buildWeb()))]);

    mkdirSync(workDir, { recursive: true });
    await run("launch-keygen", ["--dir", target.keyDir], { code: 0, says: /relayer key only/ });
    secrets.push(...LAUNCH_ROLES.map((role) => loadLaunchKey(target.keyDir, role)));
    const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
    const helpers: HelperKeyName[] = ["faucet", "gifts", ...Array.from({ length: botCount(config) }, (_, i) => botKeyName(i + 1))];
    secrets.push(...helpers.map((name) => loadLaunchKey(target.keyDir, name)));
    await run("launch-keygen", ["--dir", target.keyDir], { code: 0, says: /nothing was added/ });
    await run("launch-deploy", ["real", ...fork], { code: 1, says: /Nothing was sent/ });
    await forkTestClient().setBalance({ address: addressOf(funderKey), value: FUNDER_WEI });
    // A deployment's need, and what the house bots are filled with afterwards: the operator's reserve alone does not cover twenty.
    const faucetWei = (config.funding.faucetClaimWei ?? parseEther("1")) + parseEther(FAUCET_GAS_TEL);
    const operatorTel = formatEther(operatorNeedWei(config) + parseEther(BOT_FUND_TEL) * BigInt(botCount(config)) + faucetWei);
    await run("launch-ops", ["fund-operator", ...fork, "--amount", operatorTel], { code: 0 }, { [KEY_ENV_NAME]: funderKey });
    await run("launch-deploy", ["real", ...fork], { code: 0, says: /Read back at block[\s\S]*is the sponsor/ });
    await run("launch-ops", ["sponsor", ...fork], { code: 0, says: /already the sponsor\. Nothing was sent/ });
    await run("launch-deploy", ["real", ...fork], { code: 1, says: /already deployed/ });
    await run("launch-ops", ["env", ...fork, "--out", join(REPO_ROOT, "launch.env")], { code: 1, says: /inside the repo/ });
    await run("launch-ops", ["env", ...fork, "--out", envFile, "--bots-out", join(secretDir, "bots.env"), "--api-origin", API_ORIGIN, "--web-origin", WEB_ORIGIN]);
    await run("launch-ops", ["fund-faucet", ...fork, "--amount", formatEther(faucetWei)], { code: 0, says: /Done in block/ });
    await run("launch-ops", ["status", ...fork], { code: 0, says: /sponsor +0x\w+ is the faucet's address/ });
    const lastBot = botSlots(config.tables.map((t, i) => ({ id: i + 1, config: t }))).at(-1);
    await run("launch-ops", ["fund-bots", ...fork, "--amount", BOT_FUND_TEL], { code: 0, says: new RegExp(`bot-${lastBot?.bot} \\(table ${lastBot?.tableId}\\)`) });
    await run("launch-ops", ["fund-gifts", ...fork, "--amount", "0.001"], { code: 0, says: /Done in block/ });

    // A launch of one table, grown to the config's by add-tables: the way a deployment that is already live gets its tables.
    const grown = forkTarget(join(workDir, "grow"));
    const grow = ["--fork", join(workDir, "grow")];
    const { addresses } = createLaunchKeys(grown.keyDir);
    await forkTestClient().setBalance({ address: addresses.operator, value: FUNDER_WEI });
    await deployLaunch(grown, { ...config, tables: config.tables.slice(0, 1) }, false, print);
    await run("launch-keygen", ["--dir", grown.keyDir], { code: 0, says: /Faucet, gift-wallet and house-bot keys added/ });
    secrets.push(...LAUNCH_ROLES.map((role) => loadLaunchKey(grown.keyDir, role)), ...helpers.map((name) => loadLaunchKey(grown.keyDir, name)));
    const tableCount = config.tables.length;
    await run("launch-ops", ["add-tables", ...grow, "--dry-run"], { code: 0, says: new RegExp(`Would add ${tableCount - 1} table\\(s\\)[\\s\\S]*nothing was sent`) });
    await run("launch-ops", ["add-tables", ...grow], { code: 0, says: new RegExp(`Record written: .*\\(${tableCount} tables`) });
    await run("launch-ops", ["add-tables", ...grow], { code: 0, says: /Nothing was sent/ });
    // A replacement table is headed by its number, with its id beside it.
    await run("launch-ops", ["status", ...grow], { code: 0, says: new RegExp(`(Table ${tableCount}|\\(id ${tableCount}\\)):[\\s\\S]*hold exactly what they owe`) });
    // This deployment was made without the script's last step, so it has no sponsor yet.
    await run("launch-ops", ["sponsor", ...grow, "--dry-run"], { code: 0, says: /Would send PlayerVault\.setSponsor[\s\S]*nothing was sent/ });
    await run("launch-ops", ["sponsor", ...grow], { code: 0, says: /is the sponsor/ });
    await run("launch-ops", ["sponsor", ...grow], { code: 0, says: /Nothing was sent/ });

    const record = loadRecord(target);
    // Table 1 is replaced, so the visitors play at the first cash table that is in service.
    const playId = cashTables(config)[0]!.id;
    const deployment = deploymentOf(record, playId);
    // The visitors' amounts are those of the table they play at: they deposit its largest buy-in and sit with half of it.
    const { minBuyIn, maxBuyIn, handFee } = deployment.config;
    const funder = await makeActor("funder", funderKey, "fork");
    const relayer = await makeActor("relayer", loadLaunchKey(target.keyDir, "relayer"), "fork");
    const client = funder.signer.publicClient;
    const reader: ChainReader = { client, deployment };

    const serverEnv = parseEnvFile(readFileSync(envFile, "utf8"));
    if (docker) {
      const settings = stackSettings(serverEnv, postgresPassword, ssrSecret);
      writeSecretFile(stackEnvFile, envFileText(settings));
      const own = new DockerStack(stackEnvFile, settings);
      await own.assertNone();
      stack = own;
      print("Server: the container stack with NODE_ENV=production and Postgres; it reaches the fork at http://host.docker.internal:8547 while anvil listens on 127.0.0.1 only (Docker Desktop forwards that name to this machine's loopback)");
      await stack.up();
      print(`/readyz at the start: ${await stack.ready()}`);
      print(`The web container was healthy ${((await stack.webHealthyAfter()) / 1000).toFixed(1)} s after its start`);
      print(`Web container memory at idle: ${await stack.webMemory()}`);
      problems.push(...(await webProofProblems(stack, ssrSecret, print)));
    } else {
      web = startWeb();
      // The server refuses NODE_ENV=production with an on-disk PGlite database, so this one setting differs from the host.
      print("Server: settings from the env file; NODE_ENV=test and an on-disk PGlite database (production accepts Postgres only)");
      server = startServerWith({
        ...serverEnv, NODE_ENV: "test", DATABASE_URL: `pglite:${join(workDir, "server.db")}`, WEB_ORIGIN, TRUSTED_PROXIES: "127.0.0.1",
        PORT: String(SERVER_PORT), PUBLIC_WS_URL: WS_URL, TABLE_STDIN_STOP: "1",
      }, secrets);
      await waitForHttp(`${API_ORIGIN}/api/leaderboard`, server);
      await waitForHttp(`${WEB_ORIGIN}/leaderboard`, web);
    }

    const log = new RunLog();
    for (const [i, v] of visitors.entries()) if (i !== SIGNING_VISITOR) await forkTestClient().setBalance({ address: addressOf(v.wallet), value: PLAYER_FUNDING_WEI });
    const wallets = await Promise.all(visitors.map((v, i) => makeActor(`visitor${i}`, v.wallet, "fork")));
    const before = { wallets: await Promise.all(wallets.map((w) => client.getBalance({ address: w.signer.address }))), treasury: await client.getBalance({ address: deployment.treasury }) };
    const startBlock = (await client.getBlockNumber({ cacheTime: 0 })) + 1n;
    const pageKeys: RunKeys = { runId: "launch", relayer: generatePrivateKey(), treasury: generatePrivateKey(), players: visitors };
    browsers = await launchBrowsers(pageKeys, wallets, log, "fork", false, undefined, { botIndex: PHONE_BOT_INDEX });
    const { players, spectator, phoneSpectators } = browsers;
    /** Where the players' pages really went: API calls and game channels. */
    const called = new Set<string>();
    for (const p of players) {
      p.page.on("request", (r) => void (r.url().includes("/api/") && called.add(new URL(r.url()).origin)));
      p.page.on("websocket", (ws) => void called.add(ws.url()));
    }
    await spectator.page.goto(`${WEB_ORIGIN}/table/${playId}`);
    for (const p of phoneSpectators) await p.page.goto(`${WEB_ORIGIN}/table/${playId}`);
    const phone = players[PHONE_BOT_INDEX] as Player;
    film = new Film("fork", "launch", (players[0] as Player).page, spectator.page, print, undefined, false, [...phoneSpectators, { name: `phone-${phone.label}`, page: phone.page }]);
    film.start();

    await Promise.all(players.map((p, i) => signInAndClaim(p, PLAYER_COUNTRIES[i] as string, playId)));
    const signer = players[SIGNING_VISITOR] as Player;
    // The container stack's web app calls the API on its own origin; the other web app forwards it.
    problems.push(...(await claimBySignature(signer, visitors[SIGNING_VISITOR]!, reader, docker ? STACK_API_ORIGIN : "")));
    await together(players.filter((p) => p !== signer).map((p) => addTel(p, maxBuyIn, reader)));
    await together(players.map((p) => sitDown(p, maxBuyIn / 2n, p.index, reader)));
    expect((await client.getTransactionCount({ address: signer.address })) === 0, "the visitor who claimed by a signature sat down without having sent any transaction");
    print("Two visitors signed in and sat down: one deposited, one claimed by one signature");
    const owners = players.map((p) => p.address);
    const snapshots = [await takeSnapshot(client, deployment, owners, "after buy-ins")];
    const env: RunEnv = {
      players, spectator: spectator.page, reader, shots: new Shots("fork"), bigBlind: deployment.config.bigBlind, rng: mulberry(Math.floor(Math.random() * 2 ** 31)), print, film,
      topUp: async (p, wei) => void (await send(funder, log, { kind: "fund", to: p.address, abi: [], functionName: "", args: [], gas: GAS.transfer, value: wei })),
    };
    const orch = new Orchestrator(env, stats, "calm");
    const capAt = Date.now() + PLAY_CAP_MS;
    const assertTime = (): void => {
      if (server !== undefined && server.proc.exitCode !== null) throw new Error("the server exited while the table was open");
      if (Date.now() > capAt) throw new Error(`only ${stats.resultsSeen.size} hands ended in ${PLAY_CAP_MS / 60_000} min`);
    };
    const voidedHands: bigint[] = [];
    if (stack !== undefined) {
      const accounts: string[] = [];
      for (const p of players) accounts.push(...(await accountPageProblems(p)));
      problems.push(...accounts, ...(await ssrHeaderProblems(ssrSecret, print)));
      expect(accounts.length === 0, "the server-rendered account page shows each signed-in player (the cookie of port 4200 reaches the web server on 3200)");
      // The game channel and the chat channel, both on the API's origin.
      expect([...called].sort().join(" ") === `${STACK_API_ORIGIN} ${STACK_WS_URL} ${STACK_WS_URL}/chat`, `the pages called only the API's own origin: ${[...called].sort().join(" ")}`);
      const proof: StackProof = { stack, reader, players, orch, stats, print, expect, assertTime };
      voidedHands.push(await restartMidHand(proof, STACK_HANDS.restart));
      await stopMidHand(proof, STACK_HANDS.stop);
    }
    await orch.run(() => {
      assertTime();
      return stats.resultsSeen.size >= (docker ? STACK_HANDS.all : MIN_HANDS);
    });
    await run("launch-ops", ["status", ...fork], { code: 0, says: /hold exactly what they owe/ });
    if (stack !== undefined) print(`Web container memory after the rehearsal's page loads: ${await stack.webMemory()}`);
    await botsLeave(env, stats, orch);
    const layout = film;
    film = undefined;
    await layout.stop();
    print("Both visitors left the table and withdrew");

    problems.push(...(await settleWallets(players.map((p) => p.wallet))));
    await waitForRelayerIdle(relayer);
    const { input } = await auditFromChain({
      client, deployment, relayer, wallets: players.map((p) => p.wallet), log, stats, snapshots, before, treasury: deployment.treasury, startBlock, voidedHands, openTable: true, print,
      senders: [addressOf(loadLaunchKey(target.keyDir, "faucet"))],
    });
    // auditFromChain expects the hand fee of the table runs; this table charges its own.
    const claimWei = config.funding.faucetClaimWei;
    const report = auditRun({ ...input, expected: { ...input.expected, handFee, ...(claimWei === undefined ? {} : { claimWei }) } });
    for (const note of report.notes ?? []) print(note);
    const timedOut = timedOutTurns(input.logs, deployment.config.actTimeout);
    for (const turn of timedOut) print(timedOutLine(turn));
    expect(timedOut.every((t) => t.why !== "unexplained"), `every timed-out turn has its reason (${timedOut.length})`);
    expect(input.logs.filter((l) => l.name === "BoughtIn").length === VISITORS, "each visitor sat down once in the whole run");
    print(`Audit: ${report.summary.hands} hands (${report.summary.settled} settled, ${report.summary.voided} voided), ${report.summary.transactions} transactions, ${report.problems.length} problem(s)`);
    problems.push(...report.problems, ...stats.violations);
    expect(report.summary.settled >= MIN_HANDS, `at least ${MIN_HANDS} hands settled`);
    expect(stats.deckChecksOk > 0 && stats.deckChecksBad === 0, "the page's own deck check was ok");
    expect(!layoutFails(layout.layoutProblems.length), `the layout check found no problem (${layout.layoutFile})`);

    const [first, second] = players as [Player, Player];
    // The first visitor puts some TEL back in, so that there is something to take out while the vault is paused.
    await addTel(first, minBuyIn, reader);
    await run("launch-ops", ["status", ...fork], { code: 0, says: /money-in is open/ });
    await run("launch-ops", ["pause", ...fork], { code: 0, says: /money-in is paused/ });
    await run("launch-ops", ["status", ...fork], { code: 0, says: /money-in is PAUSED/ });
    const refused = await depositRefusal(reader, second.address, minBuyIn);
    expect(refused === "PausedError", `a deposit is refused while paused (${String(refused)})`);
    const taken = await withdrawAll(first, reader);
    expect(taken === minBuyIn &&(await lobbyOf(reader, first.address)) === 0n, "a withdraw through the page works while paused");
    await run("launch-ops", ["unpause", ...fork], { code: 0, says: /money-in is open/ });
    expect((await depositRefusal(reader, second.address, minBuyIn)) === null,"a deposit is accepted again after unpause");
    await run("launch-ops", ["flag", ...fork, "--address", second.address, "--flags", "blocked-region"], { code: 0, says: /has the flags blocked-region/ });
    expect((await depositRefusal(reader, second.address, minBuyIn)) === "Flagged","a deposit of a flagged address is refused");
    await run("launch-ops", ["flag", ...fork, "--address", second.address, "--flags", "none"], { code: 0, says: /has the flags none/ });
    await run("launch-ops", ["flag", ...fork, "--address", record.roles.relayer, "--flags", "none"], { code: 1, says: /must stay flagged as staff/ });
    await run("launch-ops", ["fund-relayer", ...fork, "--amount", "0.01"], { code: 0, says: /Done in block/ });
    await run("launch-ops", ["sweep", ...fork], { code: 1, says: /--server-stopped/ });

    if (stack !== undefined) {
      const cleanBefore = cleanStops(await stack.serverLog());
      await stack.stopServer();
      await cleanStopSeen({ stack, print, expect }, cleanBefore, "docker compose stop server at the end");
    } else expect(server !== undefined && (await stopServer(server, print)) === "graceful", "the server stopped cleanly");
    await run("launch-ops", ["sweep", ...fork, "--server-stopped"], { code: 0, says: /no rake to sweep and no hand fees to claim/ });
    await run("launch-ops", ["status", ...fork], { code: 0, says: /every seat is empty/ });
    expect((await client.getBalance({ address: deployment.vault })) === 0n && (await client.getBalance({ address: deployment.ledger })) === 0n, "both contracts are empty at the end");
    problems.push(...(await settleWallets(players.map((p) => p.wallet))));

    const returnTo = addressOf(generatePrivateKey());
    await proveDrain({
      target, client, print, expect, returnTo, otherKeys: grown.keyDir, wrongDir: join(workDir, "wrong-keys"),
      drain: (flags, code, over) => run("launch-ops", ["drain", "--fork", over?.fork ?? workDir, "--return-to", over?.to ?? returnTo, ...flags], { code }),
    });
    // The move needs a server of its own on the second deployment; the container stack's rehearsal leaves it out.
    if (stack === undefined) {
      const nextEnvFile = join(secretDir, "server-next.env");
      await proveMove({
        target, client, print, expect, holder: wallets[1] as Actor, holderWei: minBuyIn,
        // A fresh actor: the server and the commands have moved the relayer's nonce since `relayer` read it.
        other: wallets[0] as Actor, relayer: await makeActor("relayer", loadLaunchKey(target.keyDir, "relayer"), "fork"), keysAfter: join(workDir, "keys-first"),
        clear: (flags) => run("launch-ops", ["clear-seats", ...fork, "--server-stopped", ...flags]),
        redeploy: async () => {
          await run("launch-ops", ["pause", ...fork], { code: 0, says: /money-in is paused/ });
          // The fork's key folder is fixed, so the first keys move aside and keygen makes a new set in their place.
          renameSync(target.keyDir, join(workDir, "keys-first"));
          await run("launch-keygen", ["--dir", target.keyDir], { code: 0, says: /relayer key only/ });
          secrets.push(...[...LAUNCH_ROLES, ...helpers].map((name) => loadLaunchKey(target.keyDir, name)));
          await run("launch-ops", ["fund-operator", ...fork], { code: 0 }, { [KEY_ENV_NAME]: funderKey });
          await run("launch-deploy", ["real", ...fork, "--again"], { code: 0, says: new RegExp(`deployment\\.adiri\\.${record.deploymentBlock}\\.json`) });
          await run("launch-ops", ["env", ...fork, "--out", nextEnvFile]);
        },
        serve: async () => {
          server = startServerWith({
            ...parseEnvFile(readFileSync(nextEnvFile, "utf8")), NODE_ENV: "test", DATABASE_URL: `pglite:${join(workDir, "server.db")}`, WEB_ORIGIN, TRUSTED_PROXIES: "127.0.0.1",
            PORT: String(SERVER_PORT), PUBLIC_WS_URL: WS_URL, TABLE_STDIN_STOP: "1",
          }, secrets);
          await waitForHttp(`${API_ORIGIN}/readyz`, server);
          expect((await fetch(`${API_ORIGIN}/readyz`)).status === 200, "the server on the second deployment is ready, with the first one's database");
          await run("launch-ops", ["status", ...fork], { code: 0, says: /money-in is open[\s\S]*hold exactly what they owe/ });
          expect((await stopServer(server, print)) === "graceful", "the second server stopped cleanly");
        },
      });
    }
    const everything = outputs.join("\n").toLowerCase();
    expect(!secrets.some((key) => everything.includes(key.slice(2).toLowerCase())), "no command printed a private key");
  } catch (error) {
    problems.push(text(error));
    for (const p of browsers?.players ?? []) problems.push(`--- ${p.label} page log ---`, ...p.logs);
    for (const c of [server, web]) if (c !== undefined) problems.push(`--- ${c.name} output (tail) ---`, ...c.tail.slice(-40));
    if (stack !== undefined) problems.push("--- server container output (tail) ---", ...(await stack.serverLog().catch(text)).split(/\r?\n/).slice(-60));
    if (stack !== undefined) problems.push("--- web container output (tail) ---", ...(await stack.webLog().catch(text)).split(/\r?\n/).slice(-40));
    problems.push(...stats.violations);
  }
  await film?.stop().catch(() => undefined);
  await browsers?.closeAll();
  stopChild(web);
  stopChild(server);
  await stack?.down().then(() => print("The container stack and its volumes are removed"), (error: unknown) => void problems.push(`removing the container stack failed: ${text(error)}`));
  anvil?.kill();
  rmSync(stackEnvFile, { force: true });
  rmSync(secretDir, { recursive: true, force: true });
  print(`Run time ${Math.round((Date.now() - started) / 1000)} s; files in ${workDir}`);
  if (problems.length > 0) {
    print(redactAll(problems.join("\n"), secrets));
    print(`${title}: FAIL`);
    return 1;
  }
  print(`${title}: PASS`);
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
