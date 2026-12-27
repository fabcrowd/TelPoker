// A practice opening on an anvil fork of Adiri, in real time (PLAN §3.18; npm run adiri:opening:fork). Fork only: there is
// no real-chain mode. An opening of an ordinary table and a tournament are planned through the admin panel's own form, a
// little over an hour ahead, and the run waits out every moment the Telegram bot posts at: one hour before, ten minutes
// before, the opening, and the call-off of the tournament nobody came to. No clock is shortened and no product constant is
// changed, so a run takes about 80 minutes. The posts go to the tests' fake Telegram API.
// `--dry` checks the run itself in a few minutes: the part before the hour mark, then the hand, the leaving and the audit at
// once. It proves nothing about the timed posts and never says PASS. Run it as `npx tsx scripts/opening-fork.ts --dry` in
// adiri/: npm takes a `--dry` given to `npm run` as its own.
import type { Page } from "@playwright/test";
import { generatePrivateKey } from "viem/accounts";
import type { Hex } from "viem";
import { TOURNAMENT_TABLES } from "@telcoinpoker/shared";
import { addressOf } from "../src/table/keys.js";
import { perform } from "../src/table/browser/act.js";
import { openHandId, seatedAt, type ChainReader } from "../src/table/browser/chainView.js";
import { childWatch, stopServer, waitForHttp, type Child } from "../src/table/browser/children.js";
import { API_ORIGIN, WEB_ORIGIN } from "../src/table/browser/env.js";
import { astrayPosts, judgePost, offsetText,POST_WITHIN_MS, type BotPost, type ExpectedPost } from "../src/table/browser/eventPosts.js";
import { apiData, bodyText, check, failed, GAS_WEI, openPlayers, planEvent, print, refusalOf, runAndStop, sitButtons, startTelegram, type EventRun } from "../src/table/browser/eventRun.js";
import { settleWallets, waitForRelayerIdle } from "../src/table/browser/finish.js";
import { launchChrome } from "../src/table/browser/launch.js";
import { cashTables } from "../src/table/browser/newcomer/expect.js";
import { auditFork } from "../src/table/browser/newcomer/forkAudit.js";
import { fund, startForkServer, startForkStack, type ForkChain, type StackOptions } from "../src/table/browser/newcomer/forkStack.js";
import { addTel, leaveTable, openTable, signInAndClaim, sitDown, withdrawAll } from "../src/table/browser/onboard.js";
import { playDatabaseUrl } from "../src/table/browser/playOptions.js";
import { sleep, waitUntil, type Player } from "../src/table/browser/player.js";
import type { Decision } from "../src/table/browser/policy.js";
import { snapshotOf } from "../src/table/browser/snapshot.js";

const MIN = 60_000;
/** The opening's start after the planning: five minutes to sign in and sit before the hour mark. */
const OPENING_AHEAD_MS = 65 * MIN;
/** The tournament's start: its posts come four minutes after the opening's. */
const CUP_AHEAD_MS = 69 * MIN;
const HOUR_MS = 60 * MIN;
const TEN_MS = 10 * MIN;
/** PLAN §3.18: a tournament with too few players is called off this long after its start. */
const GRACE_MS = 10 * MIN;
const CUP = TOURNAMENT_TABLES[0]!;
const OPENING_NAME = "Practice opening";
const CUP_NAME = "Practice cup";
/** A post is judged a little after the last moment it may arrive at. */
const JUDGE_MS = POST_WITHIN_MS + 5_000;
const DRY = process.argv[2] === "--dry";

interface Listed {
  id: number;
  name: string;
}
interface Event {
  table: number;
  startedAtMs: number | null;
  calledOffAtMs: number | null;
  callOffReason: string | null;
  results: unknown[];
}

const clockTime = (ms: number): string => new Date(ms).toISOString().slice(11, 16);
const stampUtc = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/** Waits for a moment of the run, and notices a server or a bot that has died meanwhile. */
async function until(run: EventRun, atMs: number, what: string): Promise<void> {
  if (atMs - Date.now() > 30_000) print(`waiting ${Math.round((atMs - Date.now()) / 1000)} s for ${what}`);
  for (let left = atMs - Date.now(); left > 0; left = atMs - Date.now()) {
    childWatch.check();
    if (run.telegram?.exitCode !== null) throw new Error("the Telegram bot stopped");
    await sleep(Math.min(left, 5_000));
  }
}

/** Both players act (check, or else call) until `done`. */
async function playUntil(players: readonly Player[], reader: ChainReader, hands: Set<string>, done: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 5 * MIN;
  const latenciesMs: number[] = [];
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error("the play did not end in time");
    childWatch.check();
    const handId = await openHandId(reader);
    let acted = false;
    for (const p of players) {
      if (handId === 0n) break;
      hands.add(String(handId));
      const snap = await snapshotOf(p.page).catch(() => null);
      if (snap === null || !(snap.bar.check || snap.bar.call) || snap.bar.disabled || snap.bar.pending) continue;
      const seat = await seatedAt(reader, p.address);
      if (!seat.seated) continue;
      const decision = { kind: snap.bar.check ? "check" : "call" } as Decision;
      const { bigBlind } = reader.deployment.config;
      await perform(p, decision, snap, { reader, bigBlind, handId, seat: seat.seat, latenciesMs, rng: Math.random }).catch((e) => print(`click missed: ${String(e).slice(0, 200)}`));
      acted = true;
    }
    if (!acted) await sleep(300);
  }
}

async function main(run: EventRun): Promise<void> {
  const options: StackOptions = { noBots: true, extraPlayers: 1, operatorKey: generatePrivateKey(), databaseUrl: (runId) => playDatabaseUrl(runId) };
  const chain: ForkChain = await startForkStack(run.stack, print, options);
  const table = cashTables(chain.config)[0]!.id;
  const deployment = chain.deployments.find((d) => d.table === table)!;
  const reader: ChainReader = { client: chain.operator.signer.publicClient, deployment };
  const stackWei = chain.config.tables[table - 1]!.minBuyInWei * 2n;

  // The plan needs the server's list of tables, and the database takes one process: list, stop, plan, start.
  const tables = await apiData<Listed[]>("/api/tables");
  const nameOf = (id: number): string => tables.find((t) => t.id === id)!.name;
  const [open, cup] = [nameOf(table), nameOf(CUP)];
  await stopServer(run.stack.server as Child, print);
  const startsAtMs = Date.now() + OPENING_AHEAD_MS;
  const cupAtMs = startsAtMs + (CUP_AHEAD_MS - OPENING_AHEAD_MS);
  planEvent(chain, tables, { kind: "open", table: String(table), name: OPENING_NAME, utc: String(startsAtMs), date: "", time: "", closes: "hour" });
  planEvent(chain, tables, { kind: "tournament", table: String(CUP), name: CUP_NAME, utc: String(cupAtMs), date: "", time: "", levelMinutes: "5", minPlayers: "3" });
  run.stack.server = startForkServer(chain, options);
  await waitForHttp(`${API_ORIGIN}/api/tables`, run.stack.server);
  const posts: BotPost[] = [];
  run.telegram = startTelegram(posts);
  print(`${open} opens ${stampUtc(startsAtMs)}, the tournament at ${cup} starts ${stampUtc(cupAtMs)}`);

  const keys: Hex[] = [chain.roles.newcomer, chain.keys.players[3]!.wallet];
  await fund(chain.operator, chain.log, keys.map((key) => [addressOf(key), GAS_WEI] as const));
  run.browser = await launchChrome(false);
  await openPlayers(run, chain, ["tel_ann", "tel_bob"], keys);
  const [ann, bob] = run.players as [Player, Player];
  for (const [i, p] of run.players.entries()) {
    await signInAndClaim(p, ["US", "NL"][i]!, table);
    await addTel(p, stackWei, reader);
    await openTable(p, table);
  }

  const hourMs = startsAtMs - HOUR_MS;
  await sitDown(ann, stackWei, 0, reader);
  check("after the planning and before the hour mark the table takes a player", Date.now() < hourMs && (await seatedAt(reader, ann.address)).seated, `seated ${seconds(hourMs - Date.now())} before the hour mark`);
  const offered = await sitButtons(bob.page);
  check("before the hour mark a newcomer is offered a seat", offered > 0, `${offered} seats offered`);

  const url = (id: number): string => `${WEB_ORIGIN}/table/${id}`;
  const expected = (name: string, words: string, id: number, button: "See" | "Join", dueMs: number): ExpectedPost => ({
    name, text: new RegExp(`^${words}`), url: url(id), label: `${button} ${nameOf(id)}`, dueMs,
  });
  const at = (ms: number): string => `at [^(]+ET \\(${clockTime(ms)} UTC\\)\\.`;
  const all = {
    openHour: expected("the opening's post one hour before", `${open} opens in 1 hour, ${at(startsAtMs)} ${OPENING_NAME}\\.`, table, "See", hourMs),
    cupHour: expected("the tournament's post one hour before", `A tournament at ${cup} starts in 1 hour, ${at(cupAtMs)} ${CUP_NAME}\\.`, CUP, "See", cupAtMs - HOUR_MS),
    openTen: expected("the opening's ten-minute warning", `${open} opens in 10 minutes\\.`, table, "See", startsAtMs - TEN_MS),
    cupTen: expected("the tournament's ten-minute warning", `${cup}: the tournament starts in 10 minutes\\. Seats are open now`, CUP, "Join", cupAtMs - TEN_MS),
    opened: expected("the opening's post", `${open} is open\\. ${OPENING_NAME}\\. Take a seat\\.`, table, "Join", startsAtMs),
    off: expected("the call-off's post", `${cup}: the tournament is called off, because too few players came\\. ${CUP_NAME}\\.`, CUP, "See", cupAtMs + GRACE_MS),
  };
  const judged = async (wanted: ExpectedPost): Promise<void> => {
    await until(run, wanted.dueMs + JUDGE_MS, wanted.name);
    const verdict = judgePost(posts, wanted);
    check(`Telegram: ${wanted.name}, once, within 60 s, with its button`, verdict.ok, verdict.detail);
  };

  const hands = new Set<string>();
  const playAndLeave = async (): Promise<void> => {
    await openTable(bob, table);
    await sitDown(bob, stackWei, 1, reader);
    check("a newcomer sits down through the page", (await seatedAt(reader, bob.address)).seated, DRY ? "dry run" : `${seconds(Date.now() - startsAtMs)} after the opening`);
    const [first, second] = [ann, bob];
    await playUntil([first, second], reader, hands, async () => hands.size > 0 && !hands.has(String(await openHandId(reader))));
    for (const p of run.players) await leaveTable(p);
    await playUntil(run.players, reader, hands, async () => (await Promise.all(run.players.map((p) => seatedAt(reader, p.address)))).every((s) => !s.seated));
  };

  const finish = async (): Promise<void> => {
    for (const p of run.players) {
      await openTable(p, table);
      await withdrawAll(p, reader);
    }
    const failures = await settleWallets(run.players.map((p) => p.wallet));
    check("no wallet transaction failed", failures.length === 0, failures.join("; "));
    await stopServer(run.stack.server as Child, print);
    await waitForRelayerIdle(chain.relayer);
    const { report } = await auditFork({ chain, newcomer: ann.address, faucet: addressOf(chain.roles.faucet), claimHashes: [], others: [bob.address], handsSeen: hands.size });
    for (const problem of report.problems) print(`audit: ${problem}`);
    // Settled on the chain: a voided hand was not played to its end.
    check("a hand is played and settled", hands.size > 0 && report.settled > 0, `${hands.size} hand(s) seen, ${report.settled} settled`);
    check("the chain audit passes", report.problems.length === 0, `${report.hands} hands, ${report.settled} settled, ${report.transactions} transactions`);
  };

  if (DRY) {
    check("before the hour mark there is no post", posts.length === 0, `${posts.length} posts`);
    await playAndLeave();
    await finish();
    return;
  }

  const lobby: Page = await run.browser.newPage();
  await lobby.goto(`${WEB_ORIGIN}/`);
  const row = lobby.getByTestId(`lobby-row-${table}`);
  const rowText = async (): Promise<string> => (await row.textContent({ timeout: 30_000 })) ?? "";

  await until(run, hourMs - 5_000, "the hour mark");
  check("before the hour mark there is no post", posts.length === 0, `${posts.length} posts 5 s before it`);

  // One hour before the opening.
  await until(run, hourMs + 2_000, "the table to close to newcomers");
  const buyIn = { type: "buyIn", table, seat: 3, amount: String(stackWei), nonce: "1", deadline: Math.floor(Date.now() / 1000) + 3600, signature: `0x${"11".repeat(65)}` };
  const refused = await refusalOf(bob, buyIn);
  check("from the hour mark a newcomer is refused with the text players read", refused === `This table opens at ${stampUtc(startsAtMs)}. No new players until then.`, `${seconds(Date.now() - hourMs)} after the mark: ${refused}`);
  const countdown = await bob.page.getByTestId("event-countdown").textContent({ timeout: 30_000 }).catch(() => null);
  check("the table shows the countdown and offers no seat", /^Opens in /.test(countdown ?? "") && (await sitButtons(bob.page)) === 0, countdown ?? "no countdown");
  const tile = await waitUntil("the lobby's countdown", 30_000, async () => (/Opens in \d/.test(await rowText()) ? rowText() : undefined)).catch(() => null);
  check("the lobby shows the countdown, with no Sit", tile !== null && (await lobby.getByRole("link", { name: `Sit at ${open}` }).count()) === 0, /Opens in [\d:]+/.exec(tile ?? "")?.[0] ?? "no countdown");
  check("the player already seated keeps the seat", (await seatedAt(reader, ann.address)).seated);
  await judged(all.openHour);
  await judged(all.cupHour);

  // Ten minutes before.
  await judged(all.openTen);
  await judged(all.cupTen);

  // The opening.
  await openTable(bob, table);
  await until(run, startsAtMs - 3_000, "the opening");
  check("just before the opening the newcomer still has no seat", (await sitButtons(bob.page)) === 0);
  // The page goes by its own clock, so the server is asked again, with its answer due before the start.
  const still = await refusalOf(bob, { ...buyIn, deadline: Math.floor(Date.now() / 1000) + 3600 });
  check("just before the opening the server still refuses the newcomer", still === refused && Date.now() < startsAtMs, `${seconds(startsAtMs - Date.now())} before the start: ${still}`);
  await until(run, startsAtMs, "the opening");
  const freed = await waitUntil("the countdown to go and a seat to be offered", 60_000, async () => ((await bob.page.getByTestId("event-countdown").count()) === 0 && (await sitButtons(bob.page)) > 0 ? Date.now() - startsAtMs : undefined), 250).catch(() => null);
  check("at the opening the table's countdown is gone by itself", freed !== null, freed === null ? "it stayed" : `${seconds(freed)} after the start`);
  const gone = await waitUntil("the lobby's countdown to go", 60_000, async () => (/Opens in/.test(await rowText()) ? undefined : Date.now() - startsAtMs), 500).catch(() => null);
  check("at the opening the lobby's countdown is gone", gone !== null, gone === null ? "it stayed" : `${seconds(gone)} after the start`);
  // The same link that must be missing while the table is closed, so that its absence then says something.
  const sit = await lobby.getByRole("link", { name: `Sit at ${open}` }).waitFor({ timeout: 30_000 }).then(() => true, () => false);
  check("after the opening the lobby offers Sit at that table", sit);
  await playAndLeave();
  await judged(all.opened);

  // The tournament nobody sat at.
  await judged(all.off);
  const event = (await apiData<Event[]>("/api/events")).find((e) => e.table === CUP);
  const offAfter = event?.calledOffAtMs == null ? null : event.calledOffAtMs - cupAtMs;
  check("the tournament with nobody seated is called off after its ten minutes of grace", offAfter !== null && offAfter >= GRACE_MS && offAfter <= GRACE_MS + POST_WITHIN_MS && event?.startedAtMs === null && event.results.length === 0, offAfter === null ? "not called off" : `${seconds(offAfter)} after the start: ${String(event?.callOffReason)}`);
  await openTable(bob, CUP);
  const said = await waitUntil("the page to say why it was called off", 60_000, async () => (event?.callOffReason != null && (await bodyText(bob.page)).includes(event.callOffReason) ? true : undefined)).catch(() => false);
  check("its table says why it was called off", said);

  await finish();
  // Time for any post that should not be there.
  await sleep(JUDGE_MS);
  const wanted = Object.values(all);
  const others = posts.filter((p) => !wanted.some((w) => w.text.test(p.text)));
  check("no other post in the whole run", others.length === 0 && posts.length === wanted.length, `${posts.length} posts, ${wanted.length} expected`);
  check("every post went to the served group's chat", astrayPosts(posts) === 0, `${astrayPosts(posts)} elsewhere`);
  for (const post of posts) {
    const isCup = post.text.includes(cup);
    print(`post ${isCup ? "tournament" : "opening"} ${offsetText(post.atMs, isCup ? cupAtMs : startsAtMs)}: ${post.text.replace(/\s+/g, " ")} [${post.button?.text} ${post.button?.url}]`);
  }
}

const verdict = (word: string): void => print(`ADIRI opening fork: ${word}`);
if (process.argv.length > (DRY ? 3 : 2)) {
  print(`This run has a fork mode only and takes --dry at most: ${process.argv.slice(2).join(" ")}`);
  verdict("FAIL");
  process.exit(1);
}

const run: EventRun = { stack: {}, players: [] };
await runAndStop(run, () => main(run));
if (DRY) print(`dry run: ${failed.length === 0 ? "ok" : "FAILED"} (no timed post was proven)`);
else verdict(failed.length === 0 ? "PASS" : "FAIL");
process.exit(failed.length === 0 ? 0 : 1);
