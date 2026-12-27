import type { ChatEvent } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHAT_BURST, CHAT_BURST_WINDOW_MS, CHAT_RETENTION_DAYS, ChatService } from "../src/chat/service";
import { loadConfig, ServerConfigError } from "../src/config";
import type { Db } from "../src/db/types";
import { chatRepo } from "../src/repos/chat";
import { playersRepo } from "../src/repos/players";
import { addr, freshDb, TEST_ORIGIN } from "./helpers";

const ALICE = addr(1);
const BOT = addr(2);
const TOO_FAST = { status: 429, code: "RATE_LIMITED", message: "You are writing too fast. Wait a few seconds." };

describe("chat service", () => {
  let db: Db;
  let service: ChatService;
  let now: number;

  beforeEach(async () => {
    db = await freshDb();
    const players = playersRepo(db);
    await players.createProfile(ALICE, "Alice", "US");
    await players.createProfile(BOT, "HouseBot", "US");
    now = 1_000_000;
    service = new ChatService({
      repo: chatRepo(db),
      players,
      moderators: new Set(),
      houseBots: new Set([BOT]),
      warn: () => undefined,
      now: () => now,
    });
  });
  afterEach(async () => {
    service.close();
    await db.close();
  });

  const count = async (): Promise<number> => (await db.query<{ n: number }>("select count(*)::int as n from chat_messages"))[0]?.n ?? -1;
  const insertAged = (body: string, days: number) =>
    db.query("insert into chat_messages (address, body, created_at) values ($1, $2, now() - make_interval(days => $3::int))", [ALICE, body, days]);

  it("refuses the sixth message of a burst until the window has passed", async () => {
    expect(CHAT_BURST).toBe(5);
    for (let i = 0; i < 5; i++) await service.post(ALICE, `m${i}`);
    await expect(service.post(ALICE, "m5")).rejects.toMatchObject(TOO_FAST);
    now += CHAT_BURST_WINDOW_MS - 1;
    await expect(service.post(ALICE, "m5")).rejects.toMatchObject(TOO_FAST);
    await expect(service.post(BOT, "other player")).resolves.toMatchObject({ text: "other player" });
    now += 1;
    await expect(service.post(ALICE, "m5")).resolves.toMatchObject({ text: "m5" });
    expect(await count()).toBe(7);
  });

  it("leaves nothing of an author who is muted while a message of theirs is on its way", async () => {
    const moderated = new ChatService({ repo: chatRepo(db), players: playersRepo(db), moderators: new Set([BOT]), houseBots: new Set(), warn: () => undefined });
    const first = await moderated.post(ALICE, "first");
    const shown = new Set<number>();
    moderated.listen((event) => {
      if (event.type === "message") shown.add(event.message.id);
      if (event.type === "removed") for (const id of event.ids) shown.delete(id);
    });
    const late = moderated.post(ALICE, "while the mute commits");
    const mute = moderated.moderate(BOT, first.id, "mute");
    const later = moderated.post(ALICE, "after it");
    await Promise.allSettled([late, mute, later]);
    await mute;
    expect((await moderated.view(null)).messages).toEqual([]);
    expect(shown.size).toBe(0);
    await expect(moderated.post(ALICE, "still here")).rejects.toMatchObject({ status: 403 });
    moderated.close();
  });

  it("does not let messages sent at the same moment pass the limit together", async () => {
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => service.post(ALICE, `m${i}`)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    const reasons = results.flatMap((r) => (r.status === "rejected" ? [(r.reason as { status: number }).status] : []));
    expect(reasons).toEqual(Array.from({ length: 7 }, () => 429));
    expect(await count()).toBe(5);
  });

  it("does not count a refused text against the limit", async () => {
    for (let i = 0; i < 10; i++) await expect(service.post(ALICE, "www.x.com")).rejects.toMatchObject({ status: 400 });
    await expect(service.post(ALICE, "hi")).resolves.toMatchObject({ text: "hi" });
  });

  it("labels a house bot, in the post, the history and the event", async () => {
    const events: ChatEvent[] = [];
    service.listen((event) => events.push(event));
    const posted = await service.post(BOT, "beep");
    await service.post(ALICE, "hi");
    expect(posted).toMatchObject({ username: "HouseBot", bot: true });
    expect((await service.view(null)).messages.map((m) => [m.username, m.bot])).toEqual([
      ["HouseBot", true],
      ["Alice", false],
    ]);
    expect(events[0]).toEqual({ type: "message", message: posted });
  });

  it("never lets a house bot write to a table's room, seated or not", async () => {
    const rooms = new ChatService({
      repo: chatRepo(db),
      players: playersRepo(db),
      moderators: new Set(),
      houseBots: new Set([BOT]),
      warn: () => undefined,
      tables: { has: () => true, mayWriteAt: async () => true },
    });
    await expect(rooms.post(BOT, "beep", 1)).rejects.toMatchObject({ status: 403, message: "Take a seat to write to the table." });
    await expect(rooms.post(ALICE, "hi", 1)).resolves.toMatchObject({ table: 1 });
    expect(await count()).toBe(1);
    rooms.close();
  });

  it("purges messages older than the retention time and keeps newer ones", async () => {
    expect(CHAT_RETENTION_DAYS).toBe(30);
    await insertAged("old", 31);
    await insertAged("recent", 29);
    await chatRepo(db).purge(CHAT_RETENTION_DAYS);
    expect((await service.view(null)).messages.map((m) => m.text)).toEqual(["recent"]);
    expect(await count()).toBe(1);
  });

  it("purges in the background when the chat is read", async () => {
    await insertAged("old", 31);
    await insertAged("young", 29);
    await service.view(null);
    await expect.poll(count).toBe(1);
  });
});

describe("chat moderators config", () => {
  const env = { DATABASE_URL: "pglite:memory", WEB_ORIGIN: TEST_ORIGIN, TELCOIN_NETWORK: "mainnet" };
  const CHECKSUMMED = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

  it("is empty when unset or blank", () => {
    expect(loadConfig(env).chatModerators).toEqual(new Set());
    expect(loadConfig({ ...env, CHAT_MODERATORS: " , " }).chatModerators).toEqual(new Set());
  });

  it("lower-cases every address", () => {
    const config = loadConfig({ ...env, CHAT_MODERATORS: ` ${CHECKSUMMED}, ${ALICE} ` });
    expect(config.chatModerators).toEqual(new Set([CHECKSUMMED.toLowerCase(), ALICE]));
  });

  it.each(["0x123", "alice", CHECKSUMMED.replace("aA", "Aa"), `${ALICE},nope`])("fails startup on %s, naming the key", (value) => {
    let thrown: unknown;
    try {
      loadConfig({ ...env, CHAT_MODERATORS: value });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ServerConfigError);
    expect((thrown as ServerConfigError).key).toBe("CHAT_MODERATORS");
    expect((thrown as Error).message).toContain("CHAT_MODERATORS");
  });
});
