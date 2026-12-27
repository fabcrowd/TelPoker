// What the fork's two runs of the scheduled games share (adiri/scripts/tournament-fork.ts and opening-fork.ts): the checks,
// the planning through the admin panel's own form, the bot on the fake Telegram API, the players' pages and the stop.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "@playwright/test";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { ADIRI } from "../../network.js";
import { makeActor } from "../chain.js";
import { stopChild } from "./children.js";
import { API_ORIGIN, WEB_ORIGIN } from "./env.js";
import type { BotPost } from "./eventPosts.js";
import { openNewcomer } from "./newcomer/context.js";
import type { ForkChain, Stack } from "./newcomer/forkStack.js";
import { WalletChains } from "./newcomer/walletChain.js";
import { playDatabaseUrl } from "./playOptions.js";
import { sleep, waitUntil, type Player } from "./player.js";

export const GAS_WEI = 20_000_000_000_000_000n;
const SERVER_DIR = fileURLToPath(new URL("../../../../server/", import.meta.url));

export const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
export const text = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const failed: string[] = [];
export function check(name: string, ok: boolean, detail = ""): void {
  print(`${ok ? "ok" : "FAILED"}: ${name}${detail === "" ? "" : ` (${detail})`}`);
  if (!ok) failed.push(name);
}

/** Keeps the page's game channel within reach, so that a message the page offers no button for can be sent on it. */
export const CHANNEL_JS = `(() => {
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
export async function refusalOf(p: Player, message: object): Promise<string> {
  await waitUntil(`${p.label}: the game channel to be proven`, 60_000, async () => ((await p.page.evaluate("window.__tp.authed && window.__tp.socket.readyState === 1")) ? true : undefined));
  await p.page.evaluate(`(() => { window.__tp.errors.length = 0; window.__tp.socket.send(${JSON.stringify(JSON.stringify(message))}); })()`);
  return waitUntil(`${p.label}: the server's answer`, 30_000, async () => ((await p.page.evaluate("window.__tp.errors[0] ?? null")) as string | null) ?? undefined);
}

export const apiData = async <T>(path: string): Promise<T> => ((await (await fetch(`${API_ORIGIN}${path}`, { signal: AbortSignal.timeout(10_000) })).json()) as { data: T }).data;

export const bodyText = (page: Page): Promise<string> => page.evaluate("document.body.innerText") as Promise<string>;
export const sitButtons = (page: Page): Promise<number> => page.locator('[data-testid^="sit-here-"]').count();

/** Plans one game with the admin panel's own form, in a process of its own (server/scripts/plan-through-admin.ts). The server must be stopped. */
export function planEvent(chain: ForkChain, tables: unknown, form: Record<string, string>): void {
  const input = { databaseUrl: playDatabaseUrl(chain.keys.runId), webOrigin: WEB_ORIGIN, tables, form };
  const done = spawnSync(process.execPath, ["--import", "tsx", "scripts/plan-through-admin.ts"], { cwd: SERVER_DIR, input: JSON.stringify(input), encoding: "utf8", timeout: 120_000 });
  const line = done.stdout.split("\n").find((l) => l.startsWith("PLANNED "));
  if (line === undefined) throw new Error(`the admin plan failed with code ${String(done.status)}:\n${done.stderr.slice(-2000)}`);
  const answer = JSON.parse(line.slice("PLANNED ".length)) as { status: number; location: string | null };
  check(`the ${form.kind === "tournament" ? "tournament" : "opening"} is planned through the admin panel's own form`, answer.status === 303 && answer.location === "/admin/events?done=game-plan", `status ${answer.status}, to ${String(answer.location)}`);
}

/** The bot on the fake Telegram API (server/scripts/telegram-fake.ts); its messages are collected in `posts`. */
export function startTelegram(posts: BotPost[]): ChildProcess {
  const proc = spawn(process.execPath, ["--import", "tsx", "scripts/telegram-fake.ts", API_ORIGIN, WEB_ORIGIN], { cwd: SERVER_DIR, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let buffer = "";
  proc.stdout?.on("data", (data: Buffer) => {
    buffer += data.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.startsWith("TELEGRAM ")) posts.push({ ...(JSON.parse(line.slice("TELEGRAM ".length)) as Omit<BotPost, "atMs">), atMs: Date.now() });
  });
  proc.stderr?.on("data", (data: Buffer) => process.stdout.write(`telegram: ${data.toString("utf8")}`));
  return proc;
}

export interface EventRun {
  stack: Stack;
  browser?: Browser;
  telegram?: ChildProcess;
  players: Player[];
}

/** One page for each wallet, added to the run as it opens. */
export async function openPlayers(run: EventRun, chain: ForkChain, names: readonly string[], keys: readonly Hex[]): Promise<void> {
  for (const [i, name] of names.entries()) {
    const key = keys[i]!;
    const wallet = { actor: await makeActor(name, key, "fork"), account: privateKeyToAccount(key), chains: new WalletChains(ADIRI.chainId) };
    const player = { ...(await openNewcomer(run.browser!, "fork", name, wallet, chain.log)), index: i, label: name };
    await player.page.addInitScript(CHANNEL_JS);
    run.players.push(player);
  }
}

/** Runs the script's walk, says where it failed, and stops everything the run started. */
export async function runAndStop(run: EventRun, walk: () => Promise<void>): Promise<void> {
  try {
    await walk();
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
}
