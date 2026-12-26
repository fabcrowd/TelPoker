// Every button the bot can show does something: no tap may seem dead.
import { ADIRI_FAUCET_URL } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { TOPICS_TEXT } from "../../src/telegram/texts";
import { configureBot } from "../../src/telegram/startup";
import { BOT_USER, buttons, env, groupChat, harness, inGroup, MEMBER, message, tap, WEB, type Harness, type Options } from "./harness";

const BOT_LINK = `https://t.me/${BOT_USER.username}`;
const ok = (data: unknown) => ({ body: { success: true, data } });
const STATS = { hands: 1, netWei: "0", bb100: null, vpip: null, pfr: null, threeBet: null, cbet: null, wtsd: null, wsd: null, wwsf: null, af: null };
const TABLE = {
  id: 3, name: "Lamp", game: "nlhe", smallBlind: "1", bigBlind: "2", minBuyIn: "3", maxBuyIn: "4", handFee: "0", maxSeats: 6,
  houseBots: 0, seats: [], status: "running", handInPlay: false, pot: null, stats: { handsSettled: 0, handsPerHour: null, avgPotBb: null },
};
const ROUTES = {
  "/api/tables": ok([TABLE]),
  "/api/faucet": ok({ enabled: true, amountWei: "100000000000", available: true, claim: null }),
  "/api/leaderboard": ok([]),
  "/api/players/Mia_1": ok({ player: { username: "Mia_1", country: "US", memberSince: "2026-12-01T00:00:00.000Z", bot: false }, stats: STATS }),
  "/readyz": { body: { ok: true, database: true, tables: [] } },
};
const SITE_PAGE = /^(\/|\/about|\/terms|\/leaderboard|\/login|\/practice|\/table\/\d+|\/players\/[A-Za-z0-9_]+)$/;
/** Far enough apart that no limit is in the way. */
const GAP_MS = 3_000;
/** A person the bot cannot write to. */
const closed: Options = {
  routes: ROUTES,
  answer: (method, payload) => (method === "sendMessage" && payload.chat_id > 0 ? { ok: false, error_code: 403, description: "Forbidden" } : undefined),
};

/** The names the bot registers, plus a player's name, plus a typed question with several answers. */
async function asked(): Promise<string[]> {
  const h = harness();
  await configureBot(h.bot.api, env());
  const names = h.of("setMyCommands")[0]!.commands.map((c: { command: string }) => `/${c.command}`) as string[];
  return [...names, "/player Mia_1", "bots and session key", "zzz"];
}

const shown = (h: Harness) => [...h.sent(), ...h.of("editMessageText")];
const dataOf = (h: Harness): string[] => [...new Set(shown(h).flatMap((p) => buttons(p).flatMap((b) => (b.callback_data ? [b.callback_data] : []))))];
const content = (p: Record<string, any>) => ({ text: p.text, keyboard: buttons(p) });

/** Sends every command and taps every button that appears, until there is no new one. */
async function walk() {
  const h = harness({ routes: ROUTES });
  for (const text of await asked()) {
    await h.clock.advance(GAP_MS);
    await h.send(message(text));
  }
  const tapped = new Map<string, Record<string, any>>();
  for (let next = dataOf(h)[0]; next !== undefined; next = dataOf(h).find((d) => !tapped.has(d))) {
    const before = h.calls.length;
    await h.clock.advance(GAP_MS);
    await h.send(tap(next));
    expect(h.calls.slice(before).map((c) => c.method), next).toEqual(["answerCallbackQuery", "editMessageText"]);
    tapped.set(next, h.of("editMessageText").at(-1)!);
  }
  return { h, tapped };
}

const start = async (payload: string) => {
  const h = harness({ routes: ROUTES });
  await h.send(message(`/start ${payload}`));
  return h.last();
};
const payloadIn = (url: string): string => {
  expect(url.startsWith(`${BOT_LINK}?start=`), url).toBe(true);
  const payload = url.slice(`${BOT_LINK}?start=`.length);
  expect(payload).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  return payload;
};

describe("every callback button", () => {
  it("edits the message when tapped in private", async () => {
    const { tapped } = await walk();
    // 3 topics, 21 answers and "All topics".
    expect(tapped.size).toBe(25);
    for (const data of tapped.keys()) expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
  });

  it("under an old group message opens the private chat at what the tap shows", async () => {
    const { tapped } = await walk();
    for (const [data, edited] of tapped) {
      const h = harness(closed);
      await h.send(tap(data, MEMBER, groupChat()));
      expect(h.of("answerCallbackQuery"), data).toHaveLength(1);
      expect(content(await start(payloadIn(h.of("answerCallbackQuery")[0]!.url))), data).toEqual(content(edited));
    }
  });
});

describe("every URL button", () => {
  it("leads to a page of the site, the faucet or the bot", async () => {
    const { h } = await walk();
    await h.clock.advance(GAP_MS);
    await h.send(inGroup("/rules"));
    const urls = shown(h).flatMap((p) => buttons(p).flatMap((b) => (b.url ? [b.url] : [])));
    // The group notice's second button leads to the lobby.
    expect(buttons(h.last())[1]).toEqual({ text: "Play now", url: `${WEB}/` });
    for (const url of urls) {
      if (url === ADIRI_FAUCET_URL || url === BOT_LINK) continue;
      expect(url.startsWith(`${WEB}/`), url).toBe(true);
      expect(new URL(url).pathname, url).toMatch(SITE_PAGE);
    }
  });

  it("with a start link gives what the command gives", async () => {
    for (const command of (await asked()).filter((text) => text.startsWith("/"))) {
      const h = harness(closed);
      await h.send(inGroup(command));
      // "More topics" under the group notice: the tap is answered with the start link of what was asked.
      await h.clock.advance(GAP_MS);
      await h.send(tap(buttons(h.last())[0]!.callback_data!, MEMBER, groupChat()));
      const direct = harness({ routes: ROUTES });
      await direct.send(message(command));
      expect(content(await start(payloadIn(h.of("answerCallbackQuery")[0]!.url))), command).toEqual(content(direct.last()));
    }
  });
});

describe("a tap that could seem dead", () => {
  it.each(["a:gone", "t:gone", "old:button", "x"])("answers %s, a button of an older version, and opens the menu", async (data) => {
    const h = harness();
    await h.send(tap(data));
    expect(h.of("answerCallbackQuery")).toHaveLength(1);
    expect(h.of("editMessageText")[0]!.text).toBe(TOPICS_TEXT);
    const old = harness(closed);
    await old.send(tap(data, MEMBER, groupChat()));
    expect(old.of("answerCallbackQuery")[0]!.url).toBe(`${BOT_LINK}?start=menu`);
  });

  it.each(["j.x", "j.-abc.1.AAAAAAAAAAAAAAAA"])("answers a join button that is not valid: %s", async (data) => {
    for (const chat of [undefined, groupChat()]) {
      const h = harness();
      await h.send(tap(data, MEMBER, chat));
      expect(h.of("answerCallbackQuery")).toHaveLength(1);
    }
  });

  const failing = (method: string, description: string) =>
    harness({ answer: (called) => (called === method ? { ok: false, error_code: 400, description } : undefined) });

  it("says nothing when the message already shows the page", async () => {
    const h = failing("editMessageText", "Bad Request: message is not modified: specified new message content is the same");
    await h.send(tap("m"));
    expect(h.sent()).toEqual([]);
    expect(h.lines).toEqual([]);
  });

  it.each(["Bad Request: message to edit not found", "Bad Request: message can't be edited"])("sends a new message after: %s", async (description) => {
    const h = failing("editMessageText", description);
    await h.send(tap("m"));
    expect(h.sent()).toHaveLength(1);
    expect(h.last().text).toBe(TOPICS_TEXT);
  });

  it("still shows the page when the tap can no longer be answered", async () => {
    const h = failing("answerCallbackQuery", "Bad Request: query is too old and response timeout expired or query ID is invalid");
    await h.send(tap("m"));
    expect(h.of("editMessageText")).toHaveLength(1);
  });
});
