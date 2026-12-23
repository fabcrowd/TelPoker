import type { ApiResponse, ChatEvent, ChatMessageView, ChatView } from "@telcoinpoker/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { POST_LIMIT } from "../src/chat/routes";
import { loadConfig } from "../src/config";
import type { Db } from "../src/db/types";
import { buildApp } from "../src/http/app";
import { authRepo } from "../src/repos/auth";
import { chatRepo } from "../src/repos/chat";
import { playersRepo } from "../src/repos/players";
import { addr, freshDb, TEST_ORIGIN } from "./helpers";

const ALICE = addr(0xa11ce);
const BOB = addr(0xb0b);
const MOD = addr(0xd00d);
const NOBODY = addr(0xeee);

describe("chat routes", () => {
  let db: Db;
  let app: FastifyInstance;
  let sockets: WebSocket[] = [];

  beforeEach(async () => {
    db = await freshDb();
    const players = playersRepo(db);
    await players.createProfile(ALICE, "Alice", "US");
    await players.createProfile(BOB, "Bobby", "CA");
    await players.createProfile(MOD, "Warden", "GB");
    app = await start();
  });
  afterEach(async () => {
    for (const socket of sockets) socket.terminate();
    sockets = [];
    await app.close();
    await db.close();
  });

  const start = (env: Record<string, string> = {}) =>
    buildApp({
      config: loadConfig({ DATABASE_URL: "pglite:memory", WEB_ORIGIN: TEST_ORIGIN, TELCOIN_NETWORK: "mainnet", CHAT_MODERATORS: MOD, ...env }),
      db,
    });

  const cookieFor = async (address: string | null): Promise<Record<string, string>> =>
    address === null ? {} : { cookie: `tp_session=${await authRepo(db).createSession(address)}` };

  const post = async (url: string, caller: string | null, payload: object, origin: string = TEST_ORIGIN) =>
    app.inject({ method: "POST", url, payload, headers: { origin, ...(await cookieFor(caller)) } });
  const say = (caller: string | null, text: string, origin?: string) => post("/api/chat", caller, { text }, origin);
  const moderate = (caller: string | null, id: number, action: "remove" | "mute") => post("/api/chat/moderate", caller, { id, action });
  const get = async (caller: string | null = null) => app.inject({ method: "GET", url: "/api/chat", headers: await cookieFor(caller) });

  const view = async (caller: string | null = null): Promise<ChatView> => {
    const res = await get(caller);
    expect(res.statusCode).toBe(200);
    return (res.json() as { data: ChatView }).data;
  };
  const texts = async (): Promise<string[]> => (await view()).messages.map((m) => m.text);
  const said = async (caller: string, text: string): Promise<ChatMessageView> => {
    const res = await say(caller, text);
    expect(res.statusCode).toBe(200);
    return (res.json() as { data: ChatMessageView }).data;
  };
  const failure = (res: { statusCode: number; json: () => unknown }) => {
    const body = res.json() as ApiResponse<never>;
    return { status: res.statusCode, ...(body.success ? {} : body.error) };
  };

  describe("posting and history", () => {
    it("refuses a signed-out caller with 401 and a caller without a profile with 403", async () => {
      expect(failure(await say(null, "hi"))).toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
      expect(failure(await say(NOBODY, "hi"))).toEqual({
        status: 403,
        code: "FORBIDDEN",
        message: "Pick a username before you write in the chat.",
      });
      expect(await texts()).toEqual([]);
    });

    it("returns the message as a view, and never a wallet address", async () => {
      const res = await say(ALICE, "  hello \n table ");
      expect(res.statusCode).toBe(200);
      const message = (res.json() as { data: ChatMessageView }).data;
      expect(message).toEqual({ id: 1, username: "Alice", country: "US", bot: false, text: "hello table", sentAt: message.sentAt });
      expect(new Date(message.sentAt).toISOString()).toBe(message.sentAt);
      const history = await get(ALICE);
      expect((history.json() as { data: ChatView }).data.messages).toEqual([message]);
      for (const body of [res.body, history.body]) {
        expect(body.toLowerCase()).not.toContain(ALICE.slice(2));
        expect(body).not.toContain("address");
      }
    });

    it("refuses another origin", async () => {
      expect(failure(await say(ALICE, "hi", "http://evil.example"))).toMatchObject({ status: 403, code: "FORBIDDEN" });
      expect(await texts()).toEqual([]);
    });

    it.each([
      ["a".repeat(201), "Keep it to 200 characters."],
      ["see www.x.com", "Links are not allowed in the chat."],
      ["   ", "Write something first."],
    ])("answers 400 with the reason", async (text, message) => {
      expect(failure(await say(ALICE, text))).toEqual({ status: 400, code: "BAD_REQUEST", message });
      expect(await texts()).toEqual([]);
    });

    it("accepts 200 emoji", async () => {
      expect((await said(ALICE, "\u{1F600}".repeat(200))).text).toBe("\u{1F600}".repeat(200));
    });

    it("serves the newest 50 messages, oldest first", async () => {
      const repo = chatRepo(db);
      for (let i = 1; i <= 55; i++) await repo.add(ALICE, `m${i}`);
      expect(await texts()).toEqual(Array.from({ length: 50 }, (_, i) => `m${i + 6}`));
    });

    it("answers 429 to the sixth message of a burst", async () => {
      for (let i = 0; i < 5; i++) await said(ALICE, `m${i}`);
      expect(failure(await say(ALICE, "m5"))).toEqual({
        status: 429,
        code: "RATE_LIMITED",
        message: "You are writing too fast. Wait a few seconds.",
      });
    });

    it("limits one client address across accounts, and no other address", async () => {
      const from = async (ip: string) => {
        const res = await app.inject({ method: "POST", url: "/api/chat", payload: { text: "hi" }, headers: { origin: TEST_ORIGIN, "x-forwarded-for": ip } });
        return res.statusCode;
      };
      for (let i = 0; i < POST_LIMIT.max; i++) expect(await from("198.51.100.1")).toBe(401);
      expect(await from("198.51.100.1")).toBe(429);
      expect(await from("198.51.100.2")).toBe(401);
    });

    it("tells each caller their standing and whether they moderate", async () => {
      await db.query("insert into chat_mutes (address, muted_until, muted_by) values ($1, now() + interval '1 hour', $2)", [BOB, MOD]);
      expect(await view()).toMatchObject({ you: "signed-out", moderator: false, connected: 0 });
      expect((await view(NOBODY)).you).toBe("no-profile");
      expect(await view(ALICE)).toMatchObject({ you: "ok", moderator: false });
      expect((await view(BOB)).you).toBe("muted");
      expect(await view(MOD)).toMatchObject({ you: "ok", moderator: true });
      await db.query("update players set excluded_reason = 'compliance' where address = $1", [ALICE]);
      expect((await view(ALICE)).you).toBe("blocked");
    });

    it("hides an excluded player's old messages and refuses new ones", async () => {
      await said(ALICE, "from alice");
      await said(BOB, "from bob");
      await db.query("update players set excluded_reason = 'self_excluded' where address = $1", [ALICE]);
      expect(await texts()).toEqual(["from bob"]);
      expect(failure(await say(ALICE, "again"))).toEqual({ status: 403, code: "FORBIDDEN", message: "This account cannot write in the chat." });
    });
  });

  describe("moderation", () => {
    it("refuses everyone who is not a moderator", async () => {
      const { id } = await said(ALICE, "hi");
      for (const action of ["remove", "mute"] as const) {
        expect(failure(await moderate(BOB, id, action))).toEqual({ status: 403, code: "FORBIDDEN", message: "Only a moderator can do that." });
        expect(failure(await moderate(ALICE, id, action)).status).toBe(403);
        expect(failure(await moderate(null, id, action)).status).toBe(401);
      }
      expect(await texts()).toEqual(["hi"]);
    });

    it("removes one message", async () => {
      const first = await said(ALICE, "one");
      await said(ALICE, "two");
      const res = await moderate(MOD, first.id, "remove");
      expect(res.json()).toEqual({ success: true, data: { ids: [first.id] } });
      expect(await texts()).toEqual(["two"]);
      expect((await moderate(MOD, first.id, "remove")).json()).toEqual({ success: true, data: { ids: [] } });
      expect((await view(ALICE)).you).toBe("ok");
    });

    it("mutes the author, hides all their messages and blocks posting until the mute expires", async () => {
      const first = await said(ALICE, "one");
      const second = await said(ALICE, "two");
      await said(BOB, "keep");
      const res = await moderate(MOD, second.id, "mute");
      const { ids } = (res.json() as { data: { ids: number[] } }).data;
      expect([...ids].sort((a, b) => a - b)).toEqual([first.id, second.id]);
      expect(await texts()).toEqual(["keep"]);
      expect(failure(await say(ALICE, "three"))).toEqual({
        status: 403,
        code: "FORBIDDEN",
        message: "A moderator has paused your chat. Try again later.",
      });
      const [mute] = await db.query<{ hours: number }>("select round(extract(epoch from muted_until - now()) / 3600)::int as hours from chat_mutes");
      expect(mute?.hours).toBe(24);
      await db.query("update chat_mutes set muted_until = now() - interval '1 second' where address = $1", [ALICE]);
      expect((await view(ALICE)).you).toBe("ok");
      await said(ALICE, "back");
      expect(await texts()).toEqual(["keep", "back"]);
    });

    it("answers 404 for an unknown id", async () => {
      for (const action of ["remove", "mute"] as const) {
        expect(failure(await moderate(MOD, 999, action))).toEqual({ status: 404, code: "NOT_FOUND", message: "That message is gone." });
      }
    });
  });

  describe("chat channel", () => {
    const listen = async (): Promise<string> => {
      await app.listen({ host: "127.0.0.1", port: 0 });
      const address = app.server.address();
      if (address === null || typeof address === "string") throw new Error("no port");
      return `127.0.0.1:${address.port}`;
    };

    /** A channel as the client at `ip` behind the trusted loopback proxy, with everything it received. */
    const connect = (host: string, ip = "198.51.100.1") => {
      const socket = new WebSocket(`ws://${host}/ws/chat`, { origin: TEST_ORIGIN, headers: { "x-forwarded-for": ip } });
      sockets.push(socket);
      const events: ChatEvent[] = [];
      socket.on("message", (data) => events.push(JSON.parse(data.toString()) as ChatEvent));
      const closed = new Promise<string>((resolve) => socket.once("close", (code, reason) => resolve(`${code} ${reason.toString()}`)));
      const opened = new Promise<void>((resolve, reject) => {
        socket.once("open", () => resolve());
        socket.once("error", reject);
      });
      return { socket, events, closed, opened };
    };

    it("gives the channel's address in GET /api/chat", async () => {
      const host = await listen();
      const body = (await (await fetch(`http://${host}/api/chat`)).json()) as { data: ChatView };
      expect(body.data.wsUrl).toBe(`ws://${host}/ws/chat`);
    });

    it("opens only for the web origin", async () => {
      const host = await listen();
      for (const origin of ["http://evil.example", undefined]) {
        const socket = new WebSocket(`ws://${host}/ws/chat`, origin === undefined ? {} : { origin });
        sockets.push(socket);
        const status = await new Promise<string>((resolve) => {
          socket.once("unexpected-response", (_req, response) => resolve(String(response.statusCode)));
          socket.once("open", () => resolve("open"));
          socket.once("error", () => resolve("error"));
        });
        expect(status).toBe("403");
      }
    });

    it("sends the count, each new message and each removal", async () => {
      const host = await listen();
      const first = connect(host);
      const second = connect(host, "198.51.100.2");
      await Promise.all([first.opened, second.opened]);
      await expect.poll(() => first.events, { timeout: 3_000 }).toContainEqual({ type: "connected", count: 2 });
      expect((await view()).connected).toBe(2);

      const message = await said(ALICE, "hello");
      await expect.poll(() => first.events).toContainEqual({ type: "message", message });
      await expect.poll(() => second.events).toContainEqual({ type: "message", message });
      await moderate(MOD, message.id, "remove");
      await expect.poll(() => first.events).toContainEqual({ type: "removed", ids: [message.id] });
      expect(JSON.stringify(first.events).toLowerCase()).not.toContain(ALICE.slice(2));

      second.socket.close();
      await expect.poll(() => first.events.at(-1), { timeout: 3_000 }).toEqual({ type: "connected", count: 1 });
    });

    it("closes a client that sends anything", async () => {
      const host = await listen();
      const client = connect(host);
      await client.opened;
      client.socket.send("hi");
      expect(await client.closed).toBe("1008 This channel only sends");
      expect(await texts()).toEqual([]);
    });

    it("caps the connections of one client address", async () => {
      await app.close();
      app = await start({ WS_MAX_CONNECTIONS_PER_IP: "2" });
      const host = await listen();
      await connect(host).opened;
      await connect(host).opened;
      expect(await connect(host).closed).toBe("1008 Too many connections from this address");
      await connect(host, "198.51.100.2").opened;
      await expect.poll(async () => (await view()).connected).toBe(3);
    });
  });
});
