// House bots are a label: HOUSE_BOTS in the config, `bot` on their seats, `houseBots` per table.
import type { ApiResponse, LeaderboardEntry, LobbyTableView, MyAccount, PlayerProfileView } from "@telcoinpoker/shared";
import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { loadConfig, ServerConfigError } from "../../src/config";
import { createDb, migrate } from "../../src/db";
import { buildApp } from "../../src/http/app";
import { authRepo } from "../../src/repos/auth";
import { playersRepo } from "../../src/repos/players";
import { statsRepo } from "../../src/repos/stats";
import type { HandRecord } from "../../src/stats/types";
import { TableHub } from "../../src/table/hub";
import type { TableLoop } from "../../src/table/tableLoop";
import { handStore } from "../../src/table/service";
import { LEDGER } from "./fakeLedger";
import { setup, until } from "./harness";

/** The loser posts the small blind and folds. */
const blindWon = (handId: string, winner: `0x${string}`, loser: `0x${string}`, amount: bigint): HandRecord => ({
  handId,
  tableId: "t",
  endedAt: new Date(),
  bigBlindWei: 2n * amount,
  lastStreetDealt: "preflop",
  seats: [{ seat: 0, player: loser }, { seat: 1, player: winner }],
  actions: [
    { street: "preflop", seat: 0, type: "postSmallBlind", amountWei: amount },
    { street: "preflop", seat: 1, type: "postBigBlind", amountWei: 2n * amount },
    { street: "preflop", seat: 0, type: "fold", amountWei: 0n },
  ],
  showdownSeats: [],
  results: [
    { seat: 0, committedWei: amount, collectedWei: 0n },
    { seat: 1, committedWei: 2n * amount, collectedWei: 3n * amount },
  ],
  rakeWei: 0n,
});

const BOT_A = "0x00000000000000000000000000000000000000aa";
const BOT_B = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359";
const BOT_C = "0x00000000000000000000000000000000000000cc";
const env = {
  DATABASE_URL: "pglite:memory",
  WEB_ORIGIN: "http://localhost:3000",
  TELCOIN_NETWORK: "adiri",
};
const tableEnv = {
  ...env,
  TABLE_IDS: "2,3",
  HAND_LEDGER_ADDRESS: LEDGER,
  PLAYER_VAULT_ADDRESS: LEDGER,
  COMPLIANCE_REGISTRY_ADDRESS: LEDGER,
  RELAYER_PRIVATE_KEY: `0x${"11".repeat(32)}`,
};

describe("HOUSE_BOTS", () => {
  it("is empty when unset", () => {
    expect(loadConfig(tableEnv).table?.houseBots).toEqual(new Map());
    expect(loadConfig({ ...tableEnv, HOUSE_BOTS: " " }).table?.houseBots).toEqual(new Map());
  });

  it("lists the addresses per table, in lower case", () => {
    const bots = loadConfig({ ...tableEnv, HOUSE_BOTS: `2:${BOT_A}, ${BOT_B} ; 3:${BOT_C};` }).table?.houseBots;
    expect(bots).toEqual(new Map([[2, new Set([BOT_A, BOT_B.toLowerCase()])], [3, new Set([BOT_C])]]));
  });

  it("reaches the table service's hand store: a bot at any table counts nothing on the leaderboard", async () => {
    const db = createDb("pglite:memory");
    await migrate(db);
    try {
      const table = loadConfig({ ...tableEnv, HOUSE_BOTS: `2:${BOT_A};3:${BOT_B}` }).table!;
      const players = playersRepo(db);
      await players.createProfile(BOT_C, "Visitor_Vic", "US");
      const person = BOT_C as `0x${string}`;
      const store = handStore(db, table);
      await store.ingestHand(blindWon("s1", person, BOT_A as `0x${string}`, 10n ** 18n), "chain");
      await store.ingestHand(blindWon("s2", person, BOT_B.toLowerCase() as `0x${string}`, 10n ** 18n), "chain");
      const [row] = await statsRepo(db, new Set()).leaderboard("net", "all", 50);
      expect(row).toMatchObject({ username: "Visitor_Vic", hands: 2, netWei: "0" });
    } finally {
      await db.close();
    }
  });

  it.each([
    ["a table that is not served", `1:${BOT_A}`],
    ["no table id", BOT_A],
    ["no address", "2:"],
    ["a bad address", "2:0x1234"],
    ["a wrong checksum", `2:${BOT_B.replace("fB", "Fb")}`],
    ["an address twice in one table", `2:${BOT_A},${BOT_A}`],
    ["an address at two tables, in two spellings", `2:${BOT_B};3:${BOT_B.toLowerCase()}`],
    ["a table twice", `2:${BOT_A};2:${BOT_C}`],
  ])("refuses %s", (_name, value) => {
    expect(() => loadConfig({ ...tableEnv, HOUSE_BOTS: value })).toThrowError(ServerConfigError);
    expect(() => loadConfig({ ...tableEnv, HOUSE_BOTS: value })).toThrowError(/HOUSE_BOTS/);
  });

  it("refuses a bot list without a table service", () => {
    expect(() => loadConfig({ ...env, HOUSE_BOTS: `2:${BOT_A}` })).toThrowError(/HOUSE_BOTS/);
  });
});

describe("house-bot marks", () => {
  it("marks the bot's seat in the table state and the lobby list", async () => {
    const bots = new Set<string>();
    const s = setup(
      [
        { seat: 0, stack: 1_000n, silentAction: true },
        { seat: 1, stack: 1_000n, silentAction: true },
      ],
      { houseBots: bots },
    );
    // One bot is seated, one is configured but away.
    bots.add(getAddress(s.players[1]?.address as string).toLowerCase()).add(BOT_A);
    await s.loop.start();
    const loops = new Map<number, TableLoop>([[1, s.loop]]);
    const hub = new TableHub({ chain: s.ledger, loops, identity: async () => null });
    const db = createDb("pglite:memory");
    await migrate(db);
    const app = await buildApp({
      config: loadConfig(env),
      db,
      tables: {
        hub,
        loops,
        webOrigin: env.WEB_ORIGIN,
        info: { chainId: 2017, contracts: { complianceRegistry: LEDGER, playerVault: LEDGER, handLedger: LEDGER }, explorerUrl: null, publicWsUrl: null },
      },
    });
    const state = s.loop.state();
    expect(state.houseBots).toBe(2);
    expect(state.seats.map((x) => [x.seat, x.bot])).toEqual([[0, false], [1, true]]);
    const res = await app.inject({ method: "GET", url: "/api/tables" });
    const lobby = (res.json() as ApiResponse<LobbyTableView[]> & { success: true }).data[0];
    expect(lobby?.houseBots).toBe(2);
    expect(lobby?.seats.map((x) => [x.seat, x.bot])).toEqual([[0, false], [1, true]]);
    await s.loop.stop(0);
    await app.close();
    await db.close();
  });

  it.each([
    ["a bot's", true],
    ["a visitor's", false],
  ])("says whether a pending buy-in is %s", async (_name, isBot) => {
    const bots = new Set<string>();
    const s = setup(
      [
        { seat: 0, stack: 500n, silentAction: true },
        { seat: 1, stack: 500n, silentAction: true },
        { seat: 2, stack: 0n, silentSeed: true },
      ],
      { houseBots: bots },
    );
    s.ledger.core.seats.delete(2);
    const carol = s.players[2]?.address as `0x${string}`;
    if (isBot) bots.add(carol.toLowerCase());
    await s.loop.start();
    const deadline = Math.floor(Date.now() / 1000) + 3600;
    const signature = `0x${"11".repeat(65)}` as const;
    await s.loop.requestBuyIn(carol, { type: "buyIn", table: 1, seat: 3, amount: "200", nonce: "3", deadline, signature });
    expect(s.sink.lastState().pending).toEqual([expect.objectContaining({ kind: "buyIn", username: "carol", bot: isBot })]);
    await s.loop.stop(0);
  });

  it("marks the bot's seat in a hand's result", async () => {
    const bots = new Set<string>();
    const s = setup(
      [
        { seat: 0, stack: 1_000n },
        { seat: 1, stack: 1_000n },
      ],
      { houseBots: bots },
    );
    bots.add(s.players[1]?.address.toLowerCase() as string);
    await s.loop.start();
    await until(() => s.sink.results().length > 0, "a hand to settle");
    expect(s.sink.results()[0]?.seats.map((x) => [x.seat, x.bot])).toEqual([[0, false], [1, true]]);
    await s.loop.stop(0);
  });

  it("marks a bot's profile and account, and no visitor's; a bot has no leaderboard row", async () => {
    const db = createDb("pglite:memory");
    await migrate(db);
    const config = loadConfig({ ...tableEnv, HOUSE_BOTS: `3:${BOT_B}` });
    const app = await buildApp({ config, db });
    const players = playersRepo(db);
    await players.createProfile(BOT_B, "House_Helper", "US");
    await players.createProfile(BOT_A, "Visitor_Vic", "US");
    await statsRepo(db, new Set()).ingestHand(blindWon("h1", BOT_B.toLowerCase() as `0x${string}`, BOT_A, 10n ** 18n), "chain");
    const get = async <T>(url: string, cookie?: string): Promise<T> => {
      const res = await app.inject({ method: "GET", url, headers: cookie ? { cookie } : {} });
      return (res.json() as { data: T }).data;
    };
    expect((await get<PlayerProfileView>("/api/players/House_Helper")).player.bot).toBe(true);
    expect((await get<PlayerProfileView>("/api/players/Visitor_Vic")).player.bot).toBe(false);
    const rows = await get<LeaderboardEntry[]>("/api/leaderboard?metric=hands");
    expect(Object.fromEntries(rows.map((r) => [r.username, r.bot]))).toEqual({ Visitor_Vic: false });
    const account = await get<MyAccount>("/api/me", `tp_session=${await authRepo(db).createSession(BOT_B)}`);
    expect(account.profile?.bot).toBe(true);
    await app.close();
    await db.close();
  });

  it("says no bots for a table without any", async () => {
    const s = setup([{ seat: 0, stack: 1_000n }]);
    await s.loop.start();
    expect(s.loop.state().houseBots).toBe(0);
    expect(s.loop.state().seats[0]?.bot).toBe(false);
    await s.loop.stop(0);
  });
});
