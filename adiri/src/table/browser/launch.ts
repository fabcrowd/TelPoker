import { chromium, type Browser, type Page } from "@playwright/test";
import type { HandResultView } from "@telcoinpoker/shared";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Mode } from "../../mode.js";
import type { Actor, RunLog } from "../chain.js";
import type { RunKeys } from "../keys.js";
import { PLAYER_NAMES } from "./env.js";
import { markPhone, PHONE_CONTEXT, PHONE_LANDSCAPE_CONTEXT, PHONE_LANDSCAPE_SPECTATOR, PHONE_SPECTATOR } from "./phone.js";
import type { Player } from "./player.js";
import { together } from "../together.js";
import { PlayerWallet } from "./walletBridge.js";

export interface Browsers {
  players: Player[];
  spectator: { browser: Browser; page: Page };
  /** Phone-size spectator pages, upright and on its side, when the run measures the phone layout. */
  phoneSpectators: { name: string; page: Page }[];
  closeAll(): Promise<void>;
}

const LOG_LINES = 40;

/** Pure: the hand result of a game-channel frame `{type:"result", result}`, or null for any other text. Unknown fields are kept. */
export function resultFromFrame(text: string): HandResultView | null {
  try {
    const message = JSON.parse(text) as { type?: unknown; result?: unknown };
    if (message.type !== "result" || typeof message.result !== "object" || message.result === null) return null;
    const result = message.result as HandResultView;
    return typeof result.handId === "string" && Array.isArray(result.seats) ? result : null;
  } catch {
    return null;
  }
}

/** Keeps the last console errors, page errors and server error frames of a page. */
export function watchPage(page: Page, results?: HandResultView[]): string[] {
  const logs: string[] = [];
  const keep = (line: string): void => {
    logs.push(line.slice(0, 300));
    if (logs.length > LOG_LINES) logs.shift();
  };
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") keep(`console ${m.type()}: ${m.text()}`);
  });
  page.on("pageerror", (e) => keep(`page error: ${e.message}`));
  page.on("websocket", (ws) => {
    ws.on("close", () => keep("game channel closed"));
    ws.on("framereceived", (f) => {
      const text = String(f.payload);
      if (text.includes("\"type\":\"error\"")) keep(`game channel: ${text}`);
      if (results !== undefined && text.includes("\"type\":\"result\"")) {
        const result = resultFromFrame(text);
        if (result !== null) results.push(result);
      }
    });
  });
  return logs;
}

/** One player: a page with an injected wallet whose key stays in Node. */
export async function openPlayer(
  browser: Browser, index: number, username: string, actor: Actor, key: Hex, log: RunLog, mode: Mode, viewport: { width: number; height: number } = { width: 1280, height: 1100 }, phone = false,
): Promise<Player> {
  const wallet = new PlayerWallet(actor, privateKeyToAccount(key), log);
  const page = await (await browser.newContext(phone ? PHONE_CONTEXT : { viewport })).newPage();
  if (phone) markPhone(page);
  await wallet.install(page);
  const results: HandResultView[] = [];
  const logs = watchPage(page, results);
  return { mode, index, label: `player${index}`, username, address: wallet.address, browser, page, wallet, logs, results };
}

/** One more Chrome instance, for a player that is not in the run's key set (the open-table guest). */
export async function launchChrome(headed: boolean): Promise<Browser> {
  return chromium.launch({ channel: "chrome", headless: !headed });
}

/** Separate Chrome instances, one page and one wallet each, plus a wallet-less spectator page. With `phone` a second spectator page of phone size, and the player `botIndex` on a phone. */
export async function launchBrowsers(keys: RunKeys, wallets: readonly Actor[], log: RunLog, mode: Mode, headed: boolean, viewport?: { width: number; height: number }, phone?: { botIndex?: number }): Promise<Browsers> {
  const opened: Browser[] = [];
  const launch = async (): Promise<Browser> => {
    const browser = await launchChrome(headed);
    opened.push(browser);
    return browser;
  };
  const closeAll = async (): Promise<void> => {
    await Promise.all(opened.map((b) => b.close().catch(() => undefined)));
  };
  const openSpectators = async (): Promise<Pick<Browsers, "spectator" | "phoneSpectators">> => {
    const browser = await launch();
    const spectator = { browser, page: await (await browser.newContext({ viewport: { width: 1280, height: 1100 } })).newPage() };
    if (phone === undefined) return { spectator, phoneSpectators: [] };
    const phoneSpectators = [];
    for (const [name, context] of [[PHONE_SPECTATOR, PHONE_CONTEXT], [PHONE_LANDSCAPE_SPECTATOR, PHONE_LANDSCAPE_CONTEXT]] as const) {
      const page = await (await browser.newContext(context)).newPage();
      markPhone(page);
      phoneSpectators.push({ name, page });
    }
    return { spectator, phoneSpectators };
  };
  const openAll = wallets.map(async (actor, index) => {
    const key = (keys.players[index] as RunKeys["players"][number]).wallet;
    return openPlayer(await launch(), index, PLAYER_NAMES[index] as string, actor, key, log, mode, viewport, index === phone?.botIndex);
  });
  try {
    const [players, spectators] = await together([together(openAll), openSpectators()]);
    return { players, ...spectators, closeAll };
  } catch (error) {
    await closeAll();
    throw error;
  }
}
