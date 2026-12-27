// The room of one table beside the Global room (PLAN 3.11).
import type { ChatEvent, ChatMessageView, ChatView, PublicTableState } from "@telcoinpoker/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { loadConfig } from "../src/config";
import type { Db } from "../src/db/types";
import { buildApp } from "../src/http/app";
import { authRepo } from "../src/repos/auth";
import { playersRepo } from "../src/repos/players";
import type { TableRoutesDeps } from "../src/table/ws";
import { addr, freshDb, TEST_ORIGIN } from "./helpers";

const ALICE = addr(0xa11ce); // seated at table 3
const BOB = addr(0xb0b); // watches
const HELD = addr(0x4e1d); // a seat of table 3 is held for them
const MOD = addr(0xd00d);

let left = false; // Alice has left table 3

const state = (table: number): PublicTableState =>
  ({
    table,
    seats: table === 3 && !left ? [{ username: "Alice" }] : [],
    holds: table === 3 ? [{ seat: 4, username: "Holder" }] : [],
    pending: table === 4 ? [{ kind: "buyIn", username: "Bobby" }] : [],
  }) as unknown as PublicTableState;

/** The parts of the table service the app's routes touch here. */
const tables = (): TableRoutesDeps =>
  ({
    hub: { connect: () => ({ receive: async () => undefined, closed: () => undefined }) },
    loops: new Map([3, 4].map((table) => [table, { table, state: () => state(table) }])),
    webOrigin: TEST_ORIGIN,
    info: { publicWsUrl: null },
  }) as unknown as TableRoutesDeps;

describe("the room of a table shown under another number", () => {
  it("is keyed by the table's id: the number is for people only", async () => {
    const db = await freshDb();
    await playersRepo(db).createProfile(ALICE, "Alice", "US");
    left = false;
    const config = loadConfig({ DATABASE_URL: "pglite:memory", WEB_ORIGIN: TEST_ORIGIN, TELCOIN_NETWORK: "mainnet" });
    const routes = tables();
    (routes.loops as Map<number, unknown>).set(3,{ table: 3, state: () => ({ ...state(3), number: 19 }) } as never);
    const app = await buildApp({ config, db, tables: routes });
    const headers = { origin: TEST_ORIGIN, cookie: `tp_session=${await authRepo(db).createSession(ALICE)}` };
    const post = (table: number) => app.inject({ method: "POST", url: "/api/chat", payload: { text: "hello", table }, headers });
    expect((await post(3)).json()).toMatchObject({ data: { table: 3 } });
    expect((await post(19)).statusCode).not.toBe(200);
    await app.close();
    await db.close();
  });
});

describe("table chat", () => {
  let db: Db;
  let app: FastifyInstance;
  let sockets: WebSocket[] = [];

  const start = (withTables = true, env: Record<string, string> = {}) =>
    buildApp({
      config: loadConfig({ DATABASE_URL: "pglite:memory", WEB_ORIGIN: TEST_ORIGIN, TELCOIN_NETWORK: "mainnet", CHAT_MODERATORS: MOD, ...env }),
      db,
      ...(withTables ? { tables: tables() } : {}),
    });

  beforeEach(async () => {
    left = false;
    db = await freshDb();
    const players = playersRepo(db);
    await players.createProfile(ALICE, "Alice", "US");
    await players.createProfile(BOB, "Bobby", "CA");
    await players.createProfile(HELD, "Holder", "US");
    await players.createProfile(MOD, "Warden", "GB");
    app = await start();
  });
  afterEach(async () => {
    for (const socket of sockets) socket.terminate();
    sockets = [];
    await app.close();
    await db.close();
  });

  const cookieFor = async (address: string): Promise<Record<string, string>> => ({ cookie: `tp_session=${await authRepo(db).createSession(address)}` });
  const post = async (caller: string, payload: object, url = "/api/chat") => app.inject({ method: "POST", url, payload, headers: { origin: TEST_ORIGIN, ...(await cookieFor(caller)) } });
  const said = async (caller: string, text: string, table?: number): Promise<ChatMessageView> => {
    const res = await post(caller, { text, ...(table === undefined ? {} : { table }) });
    expect(res.statusCode).toBe(200);
    return (res.json() as { data: ChatMessageView }).data;
  };
  const view = async (query = ""): Promise<ChatView> => {
    const res = await app.inject({ method: "GET", url: `/api/chat${query}` });
    expect(res.statusCode).toBe(200);
    return (res.json() as { data: ChatView }).data;
  };
  const texts = async (query = ""): Promise<string[]> => (await view(query)).messages.map((m) => m.text);
  const refusal = (res: { statusCode: number; json: () => unknown }) => ({ status: res.statusCode, message: (res.json() as { error: { message: string } }).error.message });
  const NOT_SEATED = { status: 403, message: "Take a seat to write to the table." };
  const NO_TABLE = { status: 400, message: "There is no table with that number." };

  it("keeps the two rooms apart and leaves Global as it was", async () => {
    const global = await said(BOB, "to all");
    const table = await said(ALICE, "to table", 3);
    expect(global).not.toHaveProperty("table");
    expect(table.table).toBe(3);
    expect(await texts()).toEqual(["to all"]);
    expect(await view()).not.toHaveProperty("table");
    expect(await view("?table=3")).toMatchObject({ table: 3, messages: [table] });
    expect(await texts("?table=4")).toEqual([]);
  });

  it("lets only somebody with a seat at the table write to it", async () => {
    await said(HELD, "my seat is held", 3);
    await said(BOB, "my buy-in is on its way", 4);
    expect(refusal(await post(BOB, { text: "psst", table: 3 }))).toEqual(NOT_SEATED);
    expect(refusal(await post(ALICE, { text: "psst", table: 4 }))).toEqual(NOT_SEATED);
    expect(await texts("?table=3")).toEqual(["my seat is held"]);
    await said(BOB, "watchers still have Global");
  });

  it("refuses a house bot of HOUSE_BOTS though it has a seat", async () => {
    await app.close();
    app = await start(true, {
      TELCOIN_NETWORK: "adiri",
      TABLE_IDS: "3,4",
      HAND_LEDGER_ADDRESS: addr(0x11),
      PLAYER_VAULT_ADDRESS: addr(0x12),
      COMPLIANCE_REGISTRY_ADDRESS: addr(0x13),
      RELAYER_PRIVATE_KEY: `0x${"11".repeat(32)}`,
      HOUSE_BOTS: `3:${ALICE}`,
    });
    expect(refusal(await post(ALICE, { text: "beep", table: 3 }))).toEqual(NOT_SEATED);
    await said(HELD, "a person", 3);
  });

  it("refuses the next message of a player who left the table", async () => {
    await said(ALICE, "still here", 3);
    left = true;
    expect(refusal(await post(ALICE, { text: "from the rail", table: 3 }))).toEqual(NOT_SEATED);
    expect(await texts("?table=3")).toEqual(["still here"]);
  });

  it("refuses an unknown table", async () => {
    expect(refusal(await post(ALICE, { text: "hi", table: 9 }))).toEqual(NO_TABLE);
    const res = await app.inject({ method: "GET", url: "/api/chat?table=9" });
    expect(refusal(res)).toEqual(NO_TABLE);
    expect((await app.inject({ method: "GET", url: "/api/chat?table=x" })).statusCode).toBe(400);
  });

  it("has no table rooms without the table service", async () => {
    await app.close();
    app = await start(false);
    expect(refusal(await post(ALICE, { text: "hi", table: 3 }))).toEqual(NO_TABLE);
    expect((await app.inject({ method: "GET", url: "/api/chat?table=3" })).statusCode).toBe(400);
    await said(ALICE, "Global works");
  });

  it("holds the burst limit and a mute across both rooms", async () => {
    for (let i = 0; i < 3; i++) await said(ALICE, `g${i}`);
    const last = await said(ALICE, "t0", 3);
    await said(ALICE, "t1", 3);
    expect((await post(ALICE, { text: "t2", table: 3 })).statusCode).toBe(429);
    await post(MOD, { id: last.id, action: "mute" }, "/api/chat/moderate");
    expect(await texts()).toEqual([]);
    expect(await texts("?table=3")).toEqual([]);
    expect((await post(ALICE, { text: "t3", table: 3 })).statusCode).toBe(403);
  });

  it("sends a table's messages only to that table's channel", async () => {
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    const connect = async (query: string) => {
      const socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws/chat${query}`, { origin: TEST_ORIGIN });
      sockets.push(socket);
      const events: ChatEvent[] = [];
      socket.on("message", (data) => events.push(JSON.parse(data.toString()) as ChatEvent));
      const closed = new Promise<string>((resolve) => socket.once("close", (code, reason) => resolve(`${code} ${reason.toString()}`)));
      await new Promise<void>((resolve, reject) => {
        socket.once("open", () => resolve());
        socket.once("error", reject);
      });
      return { events, closed, messages: () => events.flatMap((e) => (e.type === "message" ? [e.message.text] : [])) };
    };
    const [plain, three, four] = [await connect(""), await connect("?table=3"), await connect("?table=4")];
    expect(await (await connect("?table=9")).closed).toBe("1008 There is no table with that number.");
    await said(ALICE, "to table", 3);
    await said(BOB, "to all");
    await expect.poll(three.messages).toEqual(["to table", "to all"]);
    await expect.poll(plain.messages).toEqual(["to all"]);
    await expect.poll(four.messages).toEqual(["to all"]);
  });
});
