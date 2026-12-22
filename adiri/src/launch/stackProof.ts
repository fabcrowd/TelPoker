import { Phase } from "@telcoinpoker/shared";
import type { Address } from "viem";
import { fetchRunLogs } from "../table/auditFetch.js";
import { handChainView, openHandId, seatedAt, type ChainReader } from "../table/browser/chainView.js";
import { WEB_ORIGIN } from "../table/browser/env.js";
import type { Orchestrator } from "../table/browser/orchestrator.js";
import { waitUntil, type Player } from "../table/browser/player.js";
import type { RunStats } from "../table/browser/runTypes.js";
import { snapshotOf } from "../table/browser/snapshot.js";
import type { Print } from "./deploy.js";
import { cleanStops, STACK_API_ORIGIN, type DockerStack } from "./dockerStack.js";
import { handSteps } from "./handStory.js";

// The checks only the container stack can give. Players are the rehearsal's visitors, who act by clicks on their pages.

export interface StackProof {
  stack: DockerStack;
  reader: ChainReader;
  players: readonly Player[];
  orch: Orchestrator;
  stats: RunStats;
  print: Print;
  expect: (ok: boolean, what: string) => void;
  /** Throws when the play has taken too long. */
  assertTime: () => void;
}

/** The act clock, then the settle clock of every street that is still to come, with room. */
const RECOVERY_WAIT_MS = 8 * 60_000;
const NEXT_HAND_WAIT_MS = 2 * 60_000;
const HAND_LEFT_OPEN = "stopped with the hand still open";
const TURN_CARDS = 4;

const seatsNow = (r: StackProof): Promise<string> => Promise.all(r.players.map((p) => seatedAt(r.reader, p.address))).then((all) => JSON.stringify(all));

/** Plays until `results` hands have ended and a later hand is in its betting, with at least `boardCards` on the board. Returns that hand. */
async function playIntoHand(r: StackProof, results: number, boardCards: number): Promise<bigint> {
  let found = 0n;
  await r.orch.run(async () => {
    r.assertTime();
    const hand = r.orch.hand;
    if (hand === null || r.stats.resultsSeen.size < results || r.stats.resultsSeen.has(hand.id)) return false;
    if ((await handChainView(r.reader, BigInt(hand.id))).phase !== Phase.Betting) return false;
    const snap = await snapshotOf((r.players[0] as Player).page);
    if (snap.hand !== hand.id || snap.cards.filter((c) => c.area === "board").length < boardCards) return false;
    found = BigInt(hand.id);
    return true;
  });
  return found;
}

async function nextHandIsDealt(r: StackProof, previous: bigint, seatsBefore: string): Promise<void> {
  const next = await waitUntil("the next hand after the server came back", NEXT_HAND_WAIT_MS, async () => {
    const open = await openHandId(r.reader);
    return open !== 0n && open !== previous ? open : undefined;
  });
  const opened = (await fetchRunLogs(r.reader.client, r.reader.deployment)).find((l) => l.name === "HandOpened" && l.args.handId === next);
  const owners = ((opened?.args.owners as readonly Address[] | undefined) ?? []).map((o) => o.toLowerCase());
  r.expect(owners.length === r.players.length && r.players.every((p) => owners.includes(p.address.toLowerCase())) && (await seatsNow(r)) === seatsBefore, `the table dealt the next hand ${next} to the same players in the same seats`);
}

/** Restarts the server container while a hand waits for a player. Returns the hand, which the recovery voids. */
export async function restartMidHand(r: StackProof, afterResults: number): Promise<bigint> {
  const hand = await playIntoHand(r, afterResults, 0);
  r.print(`/readyz in the middle of hand ${hand}: ${await r.stack.ready()}`);
  // Ends the page checks of the earlier hands. From here on nobody acts, so the hand cannot end before the restart.
  await r.orch.finish();
  const seats = await seatsNow(r);
  const cleanBefore = cleanStops(await r.stack.serverLog());
  const from = Math.floor(Date.now() / 1000);
  await r.stack.restartServer();
  const log = await r.stack.serverLog();
  r.expect(cleanStops(log) === cleanBefore + 1 && log.includes(HAND_LEFT_OPEN), `docker compose restart server: a clean stop that left hand ${hand} open`);
  r.print(`/readyz after the restart: ${await r.stack.ready()} (${Math.floor(Date.now() / 1000) - from} s after the restart was asked for)`);
  r.expect((await openHandId(r.reader)) === hand, `hand ${hand} is still open when the server is back`);
  const phase = await waitUntil(`the recovery of hand ${hand}`, RECOVERY_WAIT_MS, async () => {
    const now = (await handChainView(r.reader, hand)).phase;
    return now === Phase.Voided || now === Phase.Settled ? now : undefined;
  }, 1_000);
  const steps = handSteps(await fetchRunLogs(r.reader.client, r.reader.deployment), String(hand), from);
  r.print(`Recovery of hand ${hand}, seconds after the restart was asked for: ${steps.join("; ")}`);
  r.expect(phase === Phase.Voided, `the recovery path ended hand ${hand} with a void`);
  await nextHandIsDealt(r, hand, seats);
  return hand;
}

/** Stops the server container while a hand is played on, checks how it stopped, and starts it again. */
export async function stopMidHand(r: StackProof, afterResults: number): Promise<void> {
  const hand = await playIntoHand(r, afterResults, TURN_CARDS);
  const seats = await seatsNow(r);
  const cleanBefore = cleanStops(await r.stack.serverLog());
  const from = Math.floor(Date.now() / 1000);
  let ended = false;
  const stopping = r.stack.stopServer().finally(() => (ended = true));
  // The players go on while the server is stopping. A failed stop is reported by the await below, not lost here.
  stopping.catch(() => undefined);
  await r.orch.run(async () => ended || (await openHandId(r.reader)) !== hand);
  await stopping;
  const steps = handSteps(await fetchRunLogs(r.reader.client, r.reader.deployment), String(hand), from);
  r.print(`Hand ${hand}, seconds after the stop was asked for: ${steps.join("; ") || "no further step"}`);
  await cleanStopSeen(r, cleanBefore, "docker compose stop server during play");
  await r.orch.finish();
  r.expect((await handChainView(r.reader, hand)).phase === Phase.Settled && (await openHandId(r.reader)) === 0n, `hand ${hand} was played to its end during the stop and no new hand opened`);
  await r.stack.startServer();
  r.print(`/readyz after the start: ${await r.stack.ready()}`);
  await nextHandIsDealt(r, hand, seats);
}

export async function cleanStopSeen(r: Pick<StackProof, "stack" | "print" | "expect">, cleanBefore: number, what: string): Promise<void> {
  const code = await r.stack.serverExitCode();
  const line = (await r.stack.serverLog()).split(/\r?\n/).filter((l) => l.trim() !== "").at(-1) ?? "";
  r.print(`${what}: the server's last log line is "${line}", exit code ${code}`);
  r.expect(code === 0 && cleanStops(await r.stack.serverLog()) === cleanBefore + 1, `${what}: clean stop with exit code 0`);
}

/** The address the account page visits come from, as Netlify would name it. A documentation address (RFC 5737), so nothing else uses its bucket. */
const NAMED_VISITOR = "203.0.113.76";

/** Loads the account page in a new tab and reads the HTML that the web server sent, before any script runs. */
export async function accountPageProblems(p: Player): Promise<string[]> {
  const context = p.page.context();
  const cookie = (await context.cookies(STACK_API_ORIGIN)).find((c) => c.httpOnly);
  const page = await context.newPage();
  // Netlify adds this header on the real site; no edge does here.
  await page.setExtraHTTPHeaders({ "x-nf-client-connection-ip": NAMED_VISITOR });
  try {
    const res = await page.goto(`${WEB_ORIGIN}/account`);
    const html = (await res?.text()) ?? "";
    return [
      ...(cookie === undefined ? [`${p.label}: the API set no httpOnly cookie`] : []),
      ...(new URL(page.url()).pathname === "/account" ? [] : [`${p.label}: the account page sent the player to ${page.url()}`]),
      ...(html.includes(p.address) && html.includes(p.username) ? [] : [`${p.label}: the server-rendered account page does not show the player's address and name`]),
    ];
  } finally {
    await page.close();
  }
}

/** Requests left in a client's rate-limit bucket, as the API answers when the web server's secret names that client. */
async function bucketLeft(client: string, secret: string): Promise<{ left: number; limit: number }> {
  const res = await fetch(`${STACK_API_ORIGIN}/api/leaderboard`, { headers: { "x-tp-ssr-secret": secret, "x-tp-client-ip": client } });
  return { left: Number(res.headers.get("x-ratelimit-remaining")), limit: Number(res.headers.get("x-ratelimit-limit")) };
}

/** A documentation address (RFC 5737): no real client has it, so its bucket is untouched. */
const UNUSED_CLIENT = "203.0.113.77";

/**
 * Call it right after a page was rendered. The API must count the web server's calls for the visitor it names: that address
 * has then used some of its requests, and a wrong secret must not open another bucket.
 */
export async function ssrHeaderProblems(secret: string, print: Print): Promise<string[]> {
  const visitor = await bucketLeft(NAMED_VISITOR, secret);
  const fresh = await bucketLeft(UNUSED_CLIENT, secret);
  const wrong = await bucketLeft("203.0.113.78", "x".repeat(64));
  print(`SSR headers: requests left ${visitor.left} for ${NAMED_VISITOR}; ${fresh.left} for an unused address; ${wrong.left} with a wrong secret (limit ${fresh.limit})`);
  return [
    ...(fresh.left === fresh.limit - 1 ? [] : ["the API did not accept the SSR headers for an unused address"]),
    ...(visitor.left < visitor.limit - 1 ? [] : ["the web server's own calls were not counted for the visitor it named"]),
    ...(wrong.left < wrong.limit - 1 ? [] : ["the API accepted the visitor's address with a wrong secret"]),
  ];
}
