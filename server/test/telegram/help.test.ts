import { describe, expect, it } from "vitest";
import { ANSWERS, TOPICS } from "../../src/telegram/answers";
import { matchQuestion } from "../../src/telegram/match";
import { escapeHtml } from "../../src/telegram/html";
import { SITE_PATHS } from "../../src/telegram/sitePaths";
import { buttons, groupChat, harness, inGroup, message, tap, WEB, BOT_USER, MEMBER } from "./harness";

const TABLE = {
  id: 3,
  name: "Lamp <b>&</b> Co",
  game: "nlhe",
  smallBlind: (5n * 10n ** 11n).toString(),
  bigBlind: (10n * 10n ** 11n).toString(),
  minBuyIn: (400n * 10n ** 11n).toString(),
  maxBuyIn: (1000n * 10n ** 11n).toString(),
  handFee: "0",
  maxSeats: 6,
  houseBots: 2,
  seats: [
    { seat: 0, username: "a", country: "US", stack: "1", bot: true },
    { seat: 1, username: "b", country: "US", stack: "1", bot: false },
  ],
  status: "running",
  handInPlay: false,
  pot: null,
  stats: { handsSettled: 0, handsPerHour: null, avgPotBb: null },
};
const ok = (data: unknown) => ({ body: { success: true, data } });
const STATS = { hands: 120, netWei: (-250n * 10n ** 11n).toString(), bb100: -3.25, vpip: 0.31, pfr: 0.2, threeBet: null, cbet: null, wtsd: null, wsd: null, wwsf: null, af: null };
const ROUTES = {
  "/api/tables": ok([TABLE]),
  "/api/faucet": ok({ enabled: true, amountWei: (50_000n * 10n ** 11n).toString(), available: false, networkLimited: true, claim: null }),
  "/api/leaderboard": ok([{ rank: 1, username: "<i>x", country: "US", hands: 40, netWei: (1200n * 10n ** 11n).toString(), bb100: 2, bot: true }]),
  "/api/players/Mia_1": ok({ player: { username: "Mia_1", country: "US", memberSince: "2026-12-01T00:00:00.000Z", bot: false }, stats: STATS }),
  "/api/players/Nobody": { status: 404, body: { success: false, error: { code: "NOT_FOUND", message: "Player not found." } } },
  "/readyz": { body: { ok: true, database: true, tables: [{ table: 1, state: "running" }, { table: 2, state: "stopping" }] } },
};

const run = async (text: string, routes: Record<string, any> = ROUTES) => {
  const h = harness({ routes });
  await h.send(message(text));
  return h;
};

describe("answers", () => {
  it("cover the site's 21 questions, short, with unique ids and known topics and pages", () => {
    expect(ANSWERS).toHaveLength(21);
    expect(new Set(ANSWERS.map((a) => a.id)).size).toBe(21);
    const pages: string[] = [SITE_PATHS.home, SITE_PATHS.about, SITE_PATHS.terms, SITE_PATHS.leaderboard, SITE_PATHS.login];
    for (const a of ANSWERS) {
      expect(TOPICS.map((t) => t.id)).toContain(a.topic);
      expect(a.text.split(/\s+/).length, a.id).toBeLessThanOrEqual(60);
      expect(pages, a.id).toContain(a.path);
    }
  });

  it("keeps every site page in one map, with no other page", () => {
    expect(SITE_PATHS).toMatchObject({ home: "/", about: "/about", terms: "/terms", leaderboard: "/leaderboard", login: "/login" });
    expect(Object.keys(SITE_PATHS).sort()).toEqual(["about", "home", "leaderboard", "login", "player", "practice", "table", "terms"]);
    expect(SITE_PATHS.practice).toBe("/practice");
    expect([SITE_PATHS.table(3), SITE_PATHS.player("Mia_1")]).toEqual(["/table/3", "/players/Mia_1"]);
  });

  it("states the operator fact word for word", () => {
    expect(ANSWERS.find((a) => a.id === "see-cards")?.text).toContain("The operator can see live cards in v1.");
  });
});

describe("keyword match", () => {
  it("answers one clear match", () => {
    expect(matchQuestion("How do I get chips?", ANSWERS)).toMatchObject({ kind: "one", answer: { id: "get-chips" } });
    expect(matchQuestion("can the operator see my cards", ANSWERS)).toMatchObject({ kind: "one", answer: { id: "see-cards" } });
  });
  it("offers several near matches", () => {
    const found = matchQuestion("bots and session key", ANSWERS);
    expect(found.kind).toBe("several");
    if (found.kind === "several") expect(found.answers.map((a) => a.id).sort()).toEqual(["bots", "session-key"]);
  });
  it("finds nothing in unrelated text", () => {
    expect(matchQuestion("the weather is nice", ANSWERS)).toEqual({ kind: "none" });
  });
});

it("escapes HTML", () => {
  expect(escapeHtml(`<a href="x">&</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
});

describe("commands", () => {
  const WELCOME = `<b>Welcome to TelcoinPoker</b>
This is the group for TelcoinPoker, free no-limit hold'em on a test network. Come here to find players for a table, get help, report problems and share ideas.
Play at ${WEB}
Test chips have no value.

<b>Get to a seat</b>
1. Open the site, connect a wallet and press Add Adiri to my wallet.
2. Sign in and claim your free test chips.
3. Pick a table, add chips in its Cashier and sit down at a free seat.

New to poker or no wallet yet? Try a practice hand first.

<b>Stay safe</b>
Admins never message a person first. Nobody asks you in Telegram for a seed phrase, a code or a wallet connection.`;

  it.each(["/start", "/start welcome", "/start cmd_start"])("%s shows the welcome, with the site and the topics", async (command) => {
    const h = await run(command);
    expect(h.last().text).toBe(WELCOME);
    expect(h.last().parse_mode).toBe("HTML");
    const rows = h.last().reply_markup.inline_keyboard;
    expect(rows[0]).toEqual([{ text: "Play now", url: `${WEB}/` }, { text: "Practice hand", url: `${WEB}/practice` }]);
    expect(rows.slice(1).flat().map((b: { callback_data?: string }) => b.callback_data).filter(Boolean)).toEqual(TOPICS.map((t) => `t:${t.id}`));
  });

  it("keeps /help and ?start=menu as they were", async () => {
    expect((await run("/help")).last().text).toContain("I help with TelcoinPoker");
    expect((await run("/start menu")).last().text).toBe("Pick a topic. Chips have no value.");
    for (const command of ["/help", "/start menu"]) expect(buttons((await run(command)).last()).map((b) => b.callback_data)).toEqual(TOPICS.map((t) => `t:${t.id}`));
  });

  it.each(["/help", "/faq"])("%s shows the topics", async (command) => {
    const h = await run(command);
    expect(buttons(h.last()).map((b) => b.callback_data)).toEqual(TOPICS.map((t) => `t:${t.id}`));
    expect(h.last().link_preview_options).toEqual({ is_disabled: true });
    expect(h.last().parse_mode).toBe("HTML");
  });

  it("walks from a topic to a question to its answer", async () => {
    const h = harness();
    await h.send(tap(`t:${TOPICS[0]!.id}`));
    const questions = h.of("editMessageText").at(-1)!;
    expect(buttons(questions).some((b) => b.callback_data === "a:get-chips")).toBe(true);
    await h.clock.advance(2_000);
    await h.send(tap("a:get-chips"));
    const answer = h.of("editMessageText").at(-1)!;
    expect(answer.text).toContain("How do I get chips to play?");
    expect(buttons(answer).find((b) => b.url)?.url).toBe(`${WEB}/`);
    await h.clock.advance(2_000);
    await h.send(tap("m"));
    expect(buttons(h.of("editMessageText").at(-1)!)).toHaveLength(TOPICS.length);
    expect(h.of("answerCallbackQuery")).toHaveLength(3);
  });

  it("opens one answer from a deep link", async () => {
    const h = await run("/start faq_see-cards");
    expect(h.last().text).toContain("The operator can see live cards in v1.");
    expect(buttons(h.last()).find((b) => b.url)?.url).toBe(`${WEB}/about`);
  });

  it("lists tables in chips, escaped, with a link each", async () => {
    const h = await run("/tables");
    expect(h.last().text).toContain("Lamp &lt;b&gt;&amp;&lt;/b&gt; Co");
    expect(h.last().text).toContain("Blinds 5/10 chips");
    expect(h.last().text).toContain("Buy-in 400 to 1,000 chips");
    expect(h.last().text).toContain("2 of 6 seats taken (1 bot)");
    expect(buttons(h.last())[0]?.url).toBe(`${WEB}/table/3`);
  });

  it("says when there are no tables", async () => {
    const h = await run("/tables", { "/api/tables": ok([]) });
    expect(h.last().text).toContain("No table is open");
  });

  it("reports the room's state from /readyz", async () => {
    expect((await run("/status")).last().text).toContain("The room is up.");
    const down = await run("/status", { "/readyz": { status: 503, body: { ok: false, database: false, tables: [] } } });
    expect(down.last().text).toContain("not ready");
  });

  it("shows the claim as switched on with its amount, never whether a person can still claim", async () => {
    const h = await run("/chips");
    expect(h.last().text).toContain("switched on");
    expect(h.last().text).toContain("50,000 chips");
    expect(h.last().text).toContain("no value");
    expect(h.last().text).not.toMatch(/used up|not available|unavailable|today|network limit/i);
    expect(buttons(h.last()).map((b) => b.url)).toContain("https://www.telcoin.network/faucet");
  });

  it("says when the claim is switched off", async () => {
    const h = await run("/chips", { "/api/faucet": ok({ enabled: false, amountWei: "0", available: false, claim: null }) });
    expect(h.last().text).toContain("switched off");
  });

  it("gives the network values of the preset", async () => {
    const text = (await run("/network")).last().text as string;
    for (const value of ["Telcoin Adiri Testnet", "2017", "https://rpc.adiri.tel", "https://adiri.telscan.io", "TEL", "Add Adiri to my wallet"]) expect(text).toContain(value);
  });

  it("shows the first five of the 7-day leaderboard, escaped and labeled", async () => {
    const h = await run("/top");
    expect(h.fetched).toEqual(["/api/leaderboard?metric=net&period=7d&limit=5"]);
    expect(h.last().text).toContain("&lt;i&gt;x (bot)");
    expect(h.last().text).toContain("+1,200 chips");
  });

  it("shows a player's main numbers and link", async () => {
    const h = await run("/player Mia_1");
    expect(h.last().text).toContain("Hands: 120");
    expect(h.last().text).toContain("-250 chips");
    expect(h.last().text).toContain("VPIP: 31%");
    expect(buttons(h.last())[0]?.url).toBe(`${WEB}/players/Mia_1`);
  });

  it("handles an unknown, a missing and a hostile username", async () => {
    expect((await run("/player Nobody")).last().text).toContain("No player");
    expect((await run("/player")).last().text).toContain("/player");
    const hostile = await run("/player <script>/../x");
    expect(hostile.fetched).toEqual([]);
    expect(hostile.last().text).not.toContain("<script>");
  });

  it.each(["/rules", "/scam", "/start"])("%s says that admins never message first", async (command) => {
    expect((await run(command)).last().text).toContain("Admins never message a person first.");
  });

  it("/scam names what is never asked and the only bot; /site links the pages", async () => {
    const scam = (await run("/scam")).last().text as string;
    for (const word of ["seed phrase", "code", "QR", "wallet", "only bot"]) expect(scam).toContain(word);
    expect(buttons((await run("/site")).last()).map((b) => b.url)).toContain(`${WEB}/about`);
  });

  it("asks two commands within 15 s only once, and again later", async () => {
    const h = harness({ routes: ROUTES });
    await h.send(message("/tables"));
    await h.clock.advance(14_000);
    await h.send(message("/tables"));
    expect(h.fetched).toHaveLength(1);
    await h.clock.advance(2_000);
    await h.send(message("/tables"));
    expect(h.fetched).toHaveLength(2);
  });

  it.each(["/tables", "/status", "/chips", "/top", "/player Mia_1"])("%s says so when the API does not answer", async (command) => {
    expect((await run(command, {})).last().text).toContain("did not answer");
  });

  it("says so when the API answers 503 or nonsense", async () => {
    const h = await run("/tables", { "/api/tables": { status: 503, body: { success: false, error: { code: "INTERNAL", message: "x" } } } });
    expect(h.last().text).toContain("did not answer");
    expect((await run("/tables", { "/api/tables": ok([{ id: 1 }]) })).last().text).toContain("did not answer");
  });
});

describe("free text", () => {
  it("answers, offers or lists topics in a private chat", async () => {
    expect((await run("how do i leave and withdraw")).last().text).toContain("How do I leave");
    expect(buttons((await run("bots and session key")).last()).map((b) => b.callback_data).sort()).toEqual(["a:bots", "a:session-key"]);
    expect(buttons((await run("zzz")).last())).toHaveLength(TOPICS.length);
  });

  it("is ignored in the group unless it replies to the bot; commands work", async () => {
    const h = harness();
    await h.send(inGroup("how do I get chips"));
    await h.send(inGroup("how do I get chips", { reply_to_message: { message_id: 1, date: 0, chat: groupChat(), from: { id: 5, is_bot: false, first_name: "o" }, text: "hi" } }));
    expect(h.sent()).toEqual([]);
    const answers = () => h.sent().filter((p) => p.chat_id === MEMBER.id);
    await h.send(inGroup("how do I get chips", { reply_to_message: { message_id: 1, date: 0, chat: groupChat(), from: BOT_USER, text: "hi" } }));
    expect(answers().at(-1)!.text).toContain("How do I get chips to play?");
    await h.clock.advance(11_000);
    await h.send(inGroup("/rules"));
    expect(answers()).toHaveLength(2);
  });
});
