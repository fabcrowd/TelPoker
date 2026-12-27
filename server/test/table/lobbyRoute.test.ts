import type { ApiResponse, HandResultView, LobbyTableView } from "@telcoinpoker/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config";
import { createDb, migrate } from "../../src/db";
import { buildApp } from "../../src/http/app";
import { TableHub } from "../../src/table/hub";
import { SettledHands, settledPot } from "../../src/table/lobbyRoute";
import type { TableLoop } from "../../src/table/tableLoop";
import type { IdentityResolver } from "../../src/table/types";
import { LEDGER } from "./fakeLedger";
import { setup, until, type PlayerSpec, type Scenario } from "./harness";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const BB = 10n;

const result = (handId: string, committed: string[], extra: Partial<HandResultView> = {}): HandResultView => ({
  handId,
  voided: false,
  board: [],
  rake: "0",
  uncalled: "0",
  seats: committed.map((c, seat) => ({ seat, username: `p${seat}`, folded: false, hole: null, committed: c, payout: "0", bot: false })),
  ...extra,
});

describe("settled hands of the last hour", () => {
  it("takes the pot from what was committed, without the uncalled part", () => {
    expect(settledPot(result("1", ["100", "40"], { uncalled: "60" }))).toBe(80n);
  });

  it("gives no rate for nine hands and one for ten", () => {
    const hands = new SettledHands();
    for (let i = 1; i <= 9; i++) hands.note(result(String(i), ["20", "20"]), i * MINUTE);
    expect(hands.rates(10 * MINUTE, BB)).toEqual({ handsPerHour: null, avgPotBb: null });
    hands.note(result("10", ["20", "35"]), 10 * MINUTE);
    // Nine pots of 40 and one of 55: 415 over ten hands is 41.5, or 4.15 big blinds.
    expect(hands.rates(10 * MINUTE, BB)).toEqual({ handsPerHour: 10, avgPotBb: 4.15 });
  });

  it("counts a hand once however often it is seen, and never a voided one", () => {
    const hands = new SettledHands();
    for (let i = 1; i <= 9; i++) hands.note(result(String(i), ["20", "20"]), 0);
    hands.note(result("9", ["20", "20"]), 1);
    hands.note(result("10", ["20", "20"], { voided: true }), 1);
    expect(hands.rates(1, BB).handsPerHour).toBeNull();
  });

  it("forgets hands older than an hour", () => {
    const hands = new SettledHands();
    for (let i = 1; i <= 12; i++) hands.note(result(String(i), ["20", "20"]), i * MINUTE);
    expect(hands.rates(HOUR + 2 * MINUTE, BB).handsPerHour).toBe(10);
    expect(hands.rates(HOUR + 3 * MINUTE, BB).handsPerHour).toBeNull();
  });
});

describe("the last pots", () => {
  it("keeps the last five, oldest first, also after they have left the hour", () => {
    const hands = new SettledHands();
    for (let i = 1; i <= 7; i++) hands.note(result(String(i), ["20", String(i * 10)], { uncalled: "5" }), i * MINUTE);
    expect(hands.pots().map((p) => p.hand)).toEqual(["3", "4", "5", "6", "7"]);
    hands.rates(5 * HOUR, BB);
    expect(hands.pots()).toHaveLength(5);
    expect(hands.pots()[0]).toEqual({ hand: "3", pot: "45", players: 2 });
  });

  it("never lists a voided hand, nor one hand twice", () => {
    const hands = new SettledHands();
    hands.note(result("1", ["20", "20"]), 0);
    hands.note(result("1", ["20", "20"]), 1);
    hands.note(result("2", ["20", "20"], { voided: true }), 2);
    expect(hands.pots().map((p) => p.hand)).toEqual(["1"]);
  });

  it("counts the dealt-in seats that are not house bots", () => {
    const hands = new SettledHands();
    const mixed = result("1", ["20", "20", "20"]);
    hands.note({ ...mixed, seats: mixed.seats.map((s, i) => ({ ...s, bot: i > 0 })) }, 0);
    hands.note({ ...mixed, handId: "2", seats: mixed.seats.map((s) => ({ ...s, bot: true })) }, 0);
    expect(hands.pots().map((p) => p.players)).toEqual([1, 0]);
  });
});

describe("GET /api/tables", () => {
  let app: FastifyInstance | null = null;
  let scenario: Scenario | null = null;
  afterEach(async () => {
    await scenario?.loop.stop(0);
    await app?.close();
    app = null;
    scenario = null;
  });

  async function start(specs: PlayerSpec[], handGapMs = 0, identity?: IdentityResolver): Promise<{ s: Scenario; read: () => Promise<{ raw: string; tables: LobbyTableView[] }> }> {
    const s = setup(specs, { handGapMs, config: { handFee: 1n }, identity });
    scenario = s;
    const loops = new Map<number, TableLoop>([[1, s.loop]]);
    const hub = new TableHub({ chain: s.ledger, loops, identity: async () => null });
    // The scripted players listen to the harness sink; the hub gets the same public messages.
    const toPlayers = s.sink.publish.bind(s.sink);
    s.sink.publish = (table, message) => {
      hub.publish(table, message);
      toPlayers(table, message);
    };
    await s.loop.start();
    const db = createDb("pglite:memory");
    await migrate(db);
    const built = await buildApp({
      config: loadConfig({ DATABASE_URL: "pglite:memory", WEB_ORIGIN: "http://localhost:3000", TELCOIN_NETWORK: "adiri" }),
      db,
      tables: {
        hub,
        loops,
        webOrigin: "http://localhost:3000",
        info: { chainId: 2017, contracts: { complianceRegistry: LEDGER, playerVault: LEDGER, handLedger: LEDGER }, explorerUrl: null, publicWsUrl: null },
      },
    });
    app = built;
    const read = async () => {
      const res = await built.inject({ method: "GET", url: "/api/tables" });
      expect(res.statusCode).toBe(200);
      const body = res.json() as ApiResponse<LobbyTableView[]>;
      if (!body.success) throw new Error("not a success");
      return { raw: res.body, tables: body.data };
    };
    return { s, read };
  }

  it("lists a waiting table with its rules and who sits there, and nothing else", async () => {
    const { s, read } = await start([{ seat: 2, stack: 1_000n }]);
    const { raw, tables } = await read();
    const config = s.ledger.core.config;
    expect(tables).toEqual([
      {
        id: 1,
        name: "Table 1",
        game: "No-limit hold'em",
        smallBlind: config.smallBlind.toString(),
        bigBlind: config.bigBlind.toString(),
        minBuyIn: config.minBuyIn.toString(),
        maxBuyIn: config.maxBuyIn.toString(),
        handFee: "1",
        maxSeats: config.maxSeats,
        houseBots: 0,
        botsMax: 0,
        seats: [{ seat: 2, username: "alice", country: "US", stack: "1000", bot: false, portrait: null }],
        status: "idle",
        handInPlay: false,
        pot: null,
        stats: { handsSettled: 0, handsPerHour: null, avgPotBb: null },
        claims: [],
        held: [],
        pots: [],
        event: null,
      },
    ]);
    expect(raw).not.toMatch(/0x/);
  });

  it("tells the table's house bots apart from the bots that join when a person sits", async () => {
    const { s, read } = await start([{ seat: 2, stack: 1_000n }]);
    const state = s.loop.state.bind(s.loop);
    s.loop.state = () => ({ ...state(), houseBots: 2, bots: { max: 5, wanted: 2, seats: [] } });
    const { tables } = await read();
    expect(tables[0]).toMatchObject({ houseBots: 2, botsMax: 5 });
  });

  it("names the seats that are held or being bought, never a seated one, and no address", async () => {
    const { s, read } = await start([{ seat: 2, stack: 1_000n }]);
    const state = s.loop.state.bind(s.loop);
    const buyIn = (id: string, seat: number | null, username: string) => ({ id, kind: "buyIn" as const, username, seat, amount: "1000", bot: false });
    s.loop.state = () => ({
      ...state(),
      holds: [
        { seat: 0, username: "dave", untilMs: 1 },
        { seat: 2, username: "alice", untilMs: 1 },
      ],
      pending: [buyIn("a", 0, "dave"), buyIn("b", 1, "erin"), buyIn("c", 1, "erin"), buyIn("d", null, "gus"), buyIn("e", 2, "frank"), { ...buyIn("f", 3, "heidi"), kind: "leave" as const }],
    });
    const { raw, tables } = await read();
    expect(tables[0]?.held).toEqual([
      { seat: 0, username: "dave" },
      { seat: 1, username: "erin" },
    ]);
    expect(raw).not.toMatch(/0x/);
  });

  it("counts a seat kept for a bot as held, with no name, and never a seat that is taken", async () => {
    const { s, read } = await start([{ seat: 2, stack: 1_000n }]);
    const state = s.loop.state.bind(s.loop);
    s.loop.state = () => ({ ...state(), houseBots: 2, bots: { max: 5, wanted: 2, seats: [5, 2] } });
    const { tables } = await read();
    expect(tables[0]?.held).toEqual([{ seat: 5, username: "" }]);
  });

  it("names the claimed seats by their number only", async () => {
    const { s, read } = await start([{ seat: 2, stack: 1_000n }]);
    const state = s.loop.state.bind(s.loop);
    s.loop.state = () => ({ ...state(), claims: [{ seat: 2, username: "dave" }] });
    const { raw, tables } = await read();
    expect(tables[0]?.claims).toEqual([2]);
    expect(raw).not.toContain("dave");
  });

  it("passes a seat's portrait through", async () => {
    const { read } = await start([{ seat: 2, stack: 1_000n }], 0, async () => ({ username: "alice", country: "US", portrait: "3.0.5.2.9.1" }));
    expect((await read()).tables[0]?.seats[0]?.portrait).toBe("3.0.5.2.9.1");
  });

  it("shows the pot of a hand in play, without cards, seeds or addresses", async () => {
    const { s, read } = await start([
      { seat: 0, stack: 1_000n, silentAction: true },
      { seat: 1, stack: 1_000n, silentAction: true },
    ]);
    await until(() => s.loop.state().hand?.turn != null, "a turn");
    const { raw, tables } = await read();
    const { smallBlind, bigBlind } = s.ledger.core.config;
    expect(tables[0]?.handInPlay).toBe(true);
    expect(tables[0]?.pot).toBe((smallBlind + bigBlind).toString());
    expect(raw).not.toMatch(/0x|hole|board|seed|owner|salt/i);
    for (const p of s.players) expect(raw.toLowerCase()).not.toContain(p.address.slice(2).toLowerCase());
  });

  it("gives the rates once ten hands have settled", async () => {
    const { s, read } = await start([
      { seat: 0, stack: 100_000n },
      { seat: 1, stack: 100_000n },
    ]);
    // Counted from here: the lobby does not see the hands that settled before its app was built.
    const before = s.loop.state().handsPlayed;
    await until(() => s.loop.state().handsPlayed >= before + 11, "eleven hands", 20_000);
    const stats = (await read()).tables[0]?.stats;
    expect(stats?.handsSettled).toBeGreaterThanOrEqual(11);
    expect(stats?.handsPerHour).toBeGreaterThanOrEqual(10);
    // Two calling stations put one big blind each into every pot.
    expect(stats?.avgPotBb).toBe(2);
    const { pots } = (await read()).tables[0]!;
    expect(pots).toHaveLength(5);
    expect(pots![0]).toMatchObject({ pot: (2n * s.ledger.core.config.bigBlind).toString(), players: 2 });
  }, 30_000);
});
