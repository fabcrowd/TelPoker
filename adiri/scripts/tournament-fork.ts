// A practice tournament on an anvil fork of Adiri (PLAN §3.18; npm run adiri:tournament:fork). Fork only: there is no
// real-chain mode. The game is planned through the admin panel's own form, three players play it to one winner in a
// browser, the server is restarted once on the way, everybody withdraws and the chain is audited. The Telegram posts go
// to the tests' fake Telegram API. A run takes about 25 minutes, most of it the clock: seats open ten minutes before the
// start and a level lasts five.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "@playwright/test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { ADIRI } from "../src/network.js";
import { adminPassChain } from "../src/launch/adminPass.js";
import { forgeBuild } from "../src/table/anvil.js";
import { makeActor } from "../src/table/chain.js";
import { addressOf } from "../src/table/keys.js";
import { perform } from "../src/table/browser/act.js";
import { lobbyOf, openHandId, seatedAt, type ChainReader } from "../src/table/browser/chainView.js";
import { childWatch, stopChild, stopServer, waitForHttp, type Child } from "../src/table/browser/children.js";
import { API_ORIGIN, WEB_ORIGIN } from "../src/table/browser/env.js";
import { settleWallets, waitForRelayerIdle } from "../src/table/browser/finish.js";
import { launchChrome } from "../src/table/browser/launch.js";
import { openNewcomer } from "../src/table/browser/newcomer/context.js";
import { auditFork } from "../src/table/browser/newcomer/forkAudit.js";
import { fund, startForkServer, startForkStack, type ForkChain, type Stack, type StackOptions } from "../src/table/browser/newcomer/forkStack.js";
import { WalletChains } from "../src/table/browser/newcomer/walletChain.js";
import { addTel, openTable, signInAndClaim, sitDown, withdrawAll } from "../src/table/browser/onboard.js";
import { playDatabaseUrl } from "../src/table/browser/playOptions.js";
import { sleep, waitUntil, type Player } from "../src/table/browser/player.js";
import type { Decision } from "../src/table/browser/policy.js";
import { snapshotOf } from "../src/table/browser/snapshot.js";

const TABLE = 9;
const LEVEL_MINUTES = 5;
const LEVEL_MS = LEVEL_MINUTES * 60_000;
const SEATING_MS = 10 * 60_000;
/** Far enough that the post of the planning and the post of the opening seats are more than five minutes apart. */
const AHEAD_MS = 16 * 60_000;
const NAME = "Practice cup";
const GAS_WEI = 20_000_000_000_000_000n;
/** A level is applied between two hands, so the chain shows it a little late. */
const APPLY_SLACK_MS = 120_000;
const PLAY_LIMIT_MS = 30 * 60_000;
const SERVER_DIR = fileURLToPath(new URL("../../server/", import.meta.url));

const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const failed: string[] = [];
const notChecked: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  print(`${ok ? "ok" : "FAILED"}: ${name}${detail === "" ? "" : ` (${detail})`}`);
  if (!ok) failed.push(name);
}

/** Keeps the page's game channel within reach, so that a message the page offers no button for can be sent on it. */
const CHANNEL_JS = `(() => {
  const Real = window.WebSocket;
  const kept = (window.__tp = { socket: null, authed: false, errors: [] });
  window.WebSocket = class extends Real {
    constructor(url, protocols) {
      super(url, protocols);
      if (!String(url).endsWith("/ws")) return;
      kept.socket = this;
      kept.authed = false;
      this.addEventListener("message", (e) => {
        const m = JSON.parse(e.data);
        if (m.type === "authed") kept.authed = true;
        if (m.type === "error") kept.errors.push(m.message);
      });
    }
  };
})()`;

/** Sends a message on the player's own proven channel and gives the server's refusal. */
async function refusalOf(p: Player, message: object): Promise<string> {
  await waitUntil(`${p.label}: the game channel to be proven`, 60_000, async () => ((await p.page.evaluate("window.__tp.authed && window.__tp.socket.readyState === 1")) ? true : undefined));
  await p.page.evaluate(`(() => { window.__tp.errors.length = 0; window.__tp.socket.send(${JSON.stringify(JSON.stringify(message))}); })()`);
  return waitUntil(`${p.label}: the server's answer`, 30_000, async () => ((await p.page.evaluate("window.__tp.errors[0] ?? null")) as string | null) ?? undefined);
}

interface Event {
  id: number;
  startsAtMs: number;
  startedAtMs: number | null;
  finishedAtMs: number | null;
  calledOffAtMs: number | null;
  winner: string | null;
  results: { username: string; place: number }[];
}
const apiData = async <T>(path: string): Promise<T> => ((await (await fetch(`${API_ORIGIN}${path}`, { signal: AbortSignal.timeout(10_000) })).json()) as { data: T }).data;
const theEvent = async (): Promise<Event> => {
  const [event] = await apiData<Event[]>("/api/events");
  if (event === undefined) throw new Error("the server lists no event");
  return event;
};

const bodyText = (page: Page): Promise<string> => page.evaluate("document.body.innerText") as Promise<string>;
const sitButtons = (page: Page): Promise<number> => page.locator('[data-testid^="sit-here-"]').count();

/** Plans the game with the admin panel's own form, in a process of its own (server/scripts/plan-through-admin.ts). */
function plan(chain: ForkChain, tables: unknown, startsAtMs: number): void {
  const input = {
    databaseUrl: playDatabaseUrl(chain.keys.runId),
    webOrigin: WEB_ORIGIN,
    tables,
    form: { kind: "tournament", table: String(TABLE), name: NAME, utc: String(startsAtMs), date: "", time: "", levelMinutes: String(LEVEL_MINUTES), minPlayers: "3" },
  };
  const done = spawnSync(process.execPath, ["--import", "tsx", "scripts/plan-through-admin.ts"], { cwd: SERVER_DIR, input: JSON.stringify(input), encoding: "utf8", timeout: 120_000 });
  const line = done.stdout.split("\n").find((l) => l.startsWith("PLANNED "));
  if (line === undefined) throw new Error(`the admin plan failed with code ${String(done.status)}:\n${done.stderr.slice(-2000)}`);
  const answer = JSON.parse(line.slice("PLANNED ".length)) as { status: number; location: string | null };
  check("the event is planned through the admin panel's own form", answer.status === 303 && answer.location === "/admin/events?done=game-plan", `status ${answer.status}, to ${String(answer.location)}`);
}

/** The bot on the fake Telegram API (server/scripts/telegram-fake.ts); its messages are collected in `posts`. */
function startTelegram(posts: string[]): ChildProcess {
  const proc = spawn(process.execPath, ["--import", "tsx", "scripts/telegram-fake.ts", API_ORIGIN, WEB_ORIGIN], { cwd: SERVER_DIR, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let buffer = "";
  proc.stdout.on("data", (data: Buffer) => {
    buffer += data.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.startsWith("TELEGRAM ")) posts.push((JSON.parse(line.slice("TELEGRAM ".length)) as { text: string }).text);
  });
  proc.stderr.on("data", (data: Buffer) => process.stdout.write(`telegram: ${data.toString("utf8")}`));
  return proc;
}

interface Run {
  stack: Stack;
  browser?: Browser;
  telegram?: ChildProcess;
  players: Player[];
}

async function main(run: Run): Promise<void> {
  const operatorKey = generatePrivateKey();
  const hostKey = generatePrivateKey();
  const issuer = addressOf(hostKey);
  let adminPass: Address | undefined;
  let databaseRun = "";
  const options: StackOptions = {
    noBots: true,
    extraPlayers: 2,
    operatorKey,
    beforeTables: async (key) => {
      process.env.FOUNDRY_PROFILE = "pass";
      try {
        await forgeBuild();
      } finally {
        delete process.env.FOUNDRY_PROFILE;
      }
      adminPass = (await adminPassChain({ mode: "fork" }).deploy(key, issuer)).address;
    },
    databaseUrl: (runId) => playDatabaseUrl((databaseRun = runId)),
    serverExtra: () => ({ ADMIN_PASS_ADDRESS: adminPass as string }),
  };
  const chain = await startForkStack(run.stack, print, options);
  if (databaseRun !== chain.keys.runId) throw new Error("the server's database is not the run's");

  const deployment = chain.deployments.find((d) => d.table === TABLE);
  if (deployment === undefined) throw new Error(`the launch config deployed no table ${TABLE}`);
  const client = chain.operator.signer.publicClient;
  const reader: ChainReader = { client, deployment };
  const stackWei = chain.config.tables[TABLE - 1]!.minBuyInWei;
  const smallBig = chain.config.tables[TABLE - 1]!.bigBlindWei;

  // The plan needs the server's list of tables, and the database takes one process: list, stop, plan, start.
  const tables = await apiData<unknown>("/api/tables");
  await stopServer(run.stack.server as Child, print);
  const startsAtMs = Date.now() + AHEAD_MS;
  plan(chain, tables, startsAtMs);
  run.stack.server = startForkServer(chain, options);
  await waitForHttp(`${API_ORIGIN}/api/tables`, run.stack.server);
  const posts: string[] = [];
  run.telegram = startTelegram(posts);

  const keys: Hex[] = [chain.roles.newcomer, chain.keys.players[3]!.wallet, chain.keys.players[4]!.wallet, hostKey];
  await fund(chain.operator, chain.log, keys.map((key) => [addressOf(key), GAS_WEI] as const));
  run.browser = await launchChrome(false);
  for (const [i, name] of ["tel_ann", "tel_bob", "tel_cy", "tel_dee"].entries()) {
    const key = keys[i]!;
    const wallet = { actor: await makeActor(name, key, "fork"), account: privateKeyToAccount(key), chains: new WalletChains(ADIRI.chainId) };
    const player = { ...(await openNewcomer(run.browser, "fork", name, wallet, chain.log)), index: i, label: name };
    await player.page.addInitScript(CHANNEL_JS);
    run.players.push(player);
  }
  const [ann, bob, cy, host] = run.players as [Player, Player, Player, Player];
  const seatedPlayers = [ann, bob, cy];

  print("countdown, before the seats open");
  await ann.page.goto(`${WEB_ORIGIN}/`);
  const lobbyShows = await waitUntil("the lobby's countdown", 60_000, async () => (/Starts in \d/.test(await bodyText(ann.page)) ? true : undefined)).catch(() => false);
  check("the lobby shows the countdown", lobbyShows);
  await openTable(ann, TABLE);
  const count = await ann.page.getByTestId("event-countdown").textContent({ timeout: 60_000 }).catch(() => null);
  check("the table shows the countdown and offers no seat", /^Starts in \d/.test(count ?? "") && (await sitButtons(ann.page)) === 0, count ?? "no countdown");

  for (const [i, p] of run.players.entries()) {
    await signInAndClaim(p, ["US", "NL", "DE", "US"][i]!, TABLE);
    await addTel(p, stackWei, reader);
    await openTable(p, TABLE);
  }
  if (Date.now() >= startsAtMs - SEATING_MS) throw new Error("the seats opened before the newcomer was tried: the run started too slowly");
  const buyIn = { type: "buyIn", table: TABLE, seat: 3, amount: String(stackWei), nonce: "1", deadline: Math.floor(Date.now() / 1000) + 3600, signature: `0x${"11".repeat(65)}` };
  const early = await refusalOf(host, buyIn);
  check("before the seats open a newcomer is refused with the text players read", /^This table is for the tournament set for .+ UTC\. Seats open ten minutes before it\.$/.test(early), early);

  print("waiting for the seats to open");
  await sleep(Math.max(0, startsAtMs - SEATING_MS + 10_000 - Date.now()));
  for (const [i, p] of seatedPlayers.entries()) await sitDown(p, stackWei, i, reader, true);
  const stacks = await Promise.all(seatedPlayers.map((p) => seatedAt(reader, p.address)));
  check("three players sit with the fixed stack", stacks.every((s) => s.seated), `${String(stackWei)} wei each`);

  print("waiting for the start");
  await sleep(Math.max(0, startsAtMs - Date.now()));
  const startedAtMs = await waitUntil("the tournament to start", 180_000, async () => (await theEvent()).startedAtMs ?? undefined, 1_000);
  await openTable(host, TABLE);
  const late = await refusalOf(host, { ...buyIn, deadline: Math.floor(Date.now() / 1000) + 3600 });
  check("a fourth buy-in after the start is refused", late === "The tournament at this table has started. Nobody can enter." && (await sitButtons(host.page)) === 0, late);
  const vote = await refusalOf(ann, { type: "startVote", table: TABLE, motion: { kind: "raiseBlinds" } });
  check("a vote is refused", vote === "Votes are off at a tournament table.", vote);
  const hostAct = await refusalOf(host, { type: "hostAct", table: TABLE, act: { kind: "raiseBlinds", level: 0 } });
  check("the host's action is refused", hostAct === "The host does not act at a tournament table.", hostAct);

  print("playing");
  const abi = (await import("../src/table/artifacts.js")).loadAllArtifacts().HandLedger.abi;
  const bigBlind = async (): Promise<bigint> => ((await client.readContract({ address: deployment.ledger, abi, functionName: "tableConfig", args: [TABLE] })) as { bigBlind: bigint }).bigBlind;
  const hands = new Set<string>();
  const latenciesMs: number[] = [];
  let riseMs: number | null = null;
  let restart: Promise<unknown> | null = null;
  let restarted = false;
  let handsAtRestart = 0;
  const knockedOut = new Map<string, boolean>();
  const deadline = Date.now() + PLAY_LIMIT_MS;
  let lastLook = 0;

  const restartServer = async (): Promise<void> => {
    const before = await theEvent();
    await stopServer(run.stack.server as Child, print);
    const seatsBefore = await Promise.all(seatedPlayers.map((p) => seatedAt(reader, p.address)));
    const blindBefore = await bigBlind();
    run.stack.server = startForkServer(chain, options);
    await waitForHttp(`${API_ORIGIN}/api/tables`, run.stack.server);
    const after = await theEvent();
    const seatsAfter = await Promise.all(seatedPlayers.map((p) => seatedAt(reader, p.address)));
    const same = after.id === before.id && after.startedAtMs === before.startedAtMs && JSON.stringify(after.results) === JSON.stringify(before.results) && JSON.stringify(seatsAfter) === JSON.stringify(seatsBefore);
    check("after the restart the entrants are the same", same, `${seatsAfter.filter((s) => s.seated).length} seated`);
    const blindAfter = await bigBlind();
    check("after the restart the level is the same", blindAfter === blindBefore && blindAfter > smallBig, `big blind ${String(blindBefore)} before, ${String(blindAfter)} after`);
  };

  for (;;) {
    if (Date.now() > deadline) throw new Error("the tournament did not end in time");
    childWatch.check();
    const handId = await openHandId(reader);
    if (handId !== 0n) hands.add(String(handId));
    if (Date.now() - lastLook > 3_000) {
      lastLook = Date.now();
      const blind = await bigBlind();
      if (riseMs === null && blind > smallBig) {
        riseMs = Date.now() - startedAtMs;
        check("the blinds rise by the clock", blind === smallBig * 2n && riseMs >= LEVEL_MS && riseMs <= LEVEL_MS + APPLY_SLACK_MS, `doubled ${Math.round(riseMs / 1000)} s after the start`);
      }
      const event = await theEvent().catch(() => null);
      if (event !== null) {
        for (const r of event.results) {
          if (r.place === 1 || knockedOut.has(r.username)) continue;
          const player = seatedPlayers.find((p) => p.username === r.username);
          if (player !== undefined) knockedOut.set(r.username, !(await seatedAt(reader, player.address)).seated);
        }
        if (event.finishedAtMs !== null) break;
      }
    }
    // One restart, between two levels, while play goes on: the server finishes its hand and stops.
    if (restart === null && riseMs !== null) {
      restart = restartServer().then(() => {
        restarted = true;
        handsAtRestart = hands.size;
      });
      restart.catch(() => undefined);
    }
    // All-ins only once the restarted server has played a hand, so that the restart is in the middle of the game.
    const allIn = restarted && hands.size > handsAtRestart + 1;
    let acted = false;
    for (const p of seatedPlayers) {
      const snap = await snapshotOf(p.page).catch(() => null);
      if (snap === null || !(snap.bar.fold || snap.bar.check || snap.bar.call) || snap.bar.disabled || snap.bar.pending || handId === 0n) continue;
      const seat = await seatedAt(reader, p.address);
      if (!seat.seated) continue;
      const decision = (allIn ? { kind: "raise", size: "allIn" } : { kind: snap.bar.check ? "check" : "fold" }) as Decision;
      // A click that misses (the hand ended, or the server was stopping) is made again on a later turn.
      await perform(p, decision, snap, { reader, bigBlind: await bigBlind(), handId, seat: seat.seat, latenciesMs, rng: Math.random }).catch((e) => print(`click missed: ${text(e).slice(0, 200)}`));
      acted = true;
    }
    if (restart !== null && restarted) await restart;
    if (!acted) await sleep(300);
  }
  check("play goes on after one restart of the server", restarted && hands.size > handsAtRestart, `${hands.size} hands, ${hands.size - handsAtRestart} after the restart`);
  if (riseMs === null) check("the blinds rise by the clock", false, "they never rose");

  const event = await theEvent();
  check("hands ran until one player held all chips", event.winner !== null && event.results.length === 3 && event.calledOffAtMs === null, `winner ${String(event.winner)}`);
  check("knocked-out players are off the table", knockedOut.size > 0 && [...knockedOut.values()].every(Boolean), [...knockedOut.keys()].join(", "));
  await openTable(host, TABLE);
  const named = await waitUntil("the page to name the winner", 60_000, async () => ((await bodyText(host.page)).includes(`${String(event.winner)} won`) ? true : undefined)).catch(() => false);
  check("the page names the winner", named);

  print("withdrawing");
  const lobbies = await Promise.all(run.players.map((p) => lobbyOf(reader, p.address)));
  const winnerAt = seatedPlayers.findIndex((p) => p.username === event.winner);
  check("chips add up: the winner holds all three stacks", lobbies[winnerAt] === stackWei * 3n && lobbies.slice(0, 3).reduce((a, b) => a + b, 0n) === stackWei * 3n, lobbies.slice(0, 3).join(", "));
  for (const p of run.players) {
    await openTable(p, TABLE);
    await withdrawAll(p, reader);
  }
  const left = await Promise.all(run.players.map((p) => lobbyOf(reader, p.address)));
  check("everybody withdraws", left.every((v) => v === 0n));

  // The end's post follows the next read of the events.
  await waitUntil("the post of the result", 90_000, async () => (posts.some((t) => t.includes("the tournament is over")) ? true : undefined), 1_000).catch(() => undefined);
  await sleep(25_000);
  for (const post of posts) print(`telegram post: ${post.replace(/\s+/g, " ")}`);
  const once = (name: string, pattern: RegExp): void => {
    const found = posts.filter((t) => pattern.test(t)).length;
    check(`Telegram: ${name}, once`, found === 1, `${found} post(s)`);
  };
  once("the planned time", /A tournament at .+ starts in /);
  once("the opening seats with the time to the start", /Seats are open now/);
  once("the start", /the tournament has started/);
  once("the result", /the tournament is over/);
  notChecked.push("the Telegram post one hour before the start: the event is planned under an hour ahead");

  const failures = await settleWallets(run.players.map((p) => p.wallet));
  check("no wallet transaction failed", failures.length === 0, failures.join("; "));
  await stopServer(run.stack.server as Child, print);
  await waitForRelayerIdle(chain.relayer);
  const { report } = await auditFork({ chain, newcomer: ann.address, faucet: addressOf(chain.roles.faucet), claimHashes: [], others: [bob.address, cy.address, host.address], handsSeen: hands.size });
  for (const problem of report.problems) print(`audit: ${problem}`);
  check("the chain audit passes", report.problems.length === 0, `${report.hands} hands, ${report.settled} settled, ${report.transactions} transactions`);
}

if (process.argv.length > 2) {
  print(`This run has a fork mode only and takes no argument: ${process.argv.slice(2).join(" ")}`);
  print("ADIRI tournament fork: FAIL");
  process.exit(1);
}

const run: Run = { stack: {}, players: [] };
try {
  await main(run);
} catch (error) {
  failed.push("the run finished");
  print(`FAILED: ${text(error)}`);
  for (const p of run.players) if (p.logs.length > 0) print(`${p.label}: ${p.logs.slice(-5).join(" | ")}`);
  if (run.stack.server !== undefined) print(run.stack.server.tail.slice(-20).join("\n"));
} finally {
  run.telegram?.stdin?.write("stop\n");
  await run.browser?.close().catch(() => undefined);
  await sleep(1_000);
  run.telegram?.kill();
  stopChild(run.stack.server);
  stopChild(run.stack.web);
  if (run.stack.anvil !== undefined) stopChild({ name: "anvil fork", proc: run.stack.anvil, tail: [] });
}
for (const line of notChecked) print(`not checked: ${line}`);
print(`ADIRI tournament fork: ${failed.length === 0 ? "PASS" : "FAIL"}`);
process.exit(failed.length === 0 ? 0 : 1);
