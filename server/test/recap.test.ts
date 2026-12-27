// GET /api/recap and the stored pot it reads: the last 24 hours of real hands with at least one person in them.
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { HandResultView } from "@telcoinpoker/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ServerConfig } from "../src/config";
import { createDb, migrate } from "../src/db";
import type { Db } from "../src/db/types";
import { buildApp } from "../src/http/app";
import { statsRepo, type HandSource } from "../src/repos/stats";
import type { HandRecord } from "../src/stats/types";
import { toHandRecord } from "../src/table/handRecorder";
import { settledPot } from "../src/table/lobbyRoute";
import { addr, freshDb, testConfig } from "./helpers";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const BOT = addr(9);
const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));
const POT_COLUMN = "008_hand_pot.sql";

interface HandOptions {
  table?: number;
  ago?: number;
  players?: `0x${string}`[];
  bigBlind?: bigint;
  source?: HandSource;
}

/** Each player puts in half of the pot; the second one takes it. */
function hand(id: string, pot: bigint, { table = 1, ago = MINUTE, players = [addr(1), addr(2)], bigBlind = 10n }: HandOptions = {}): HandRecord {
  const each = pot / 2n;
  return {
    handId: `2017:0xab:${id}`,
    tableId: `2017:0xab:${table}`,
    endedAt: new Date(Date.now() - ago),
    bigBlindWei: bigBlind,
    lastStreetDealt: "preflop",
    seats: players.map((player, seat) => ({ seat, player })),
    actions: [0, 1].map((seat) => ({ street: "preflop" as const, seat, type: seat === 0 ? ("postSmallBlind" as const) : ("postBigBlind" as const), amountWei: each })),
    showdownSeats: [],
    results: [0, 1].map((seat) => ({ seat, committedWei: each, collectedWei: seat === 1 ? pot : 0n })),
    rakeWei: 0n,
  };
}

describe("GET /api/recap", () => {
  let db: Db;
  let app: FastifyInstance;
  let time: number;

  beforeEach(async () => {
    db = await freshDb();
    time = Date.now();
    const config = { ...testConfig(), table: { houseBots: new Map([[1, new Set([BOT])]]) } } as unknown as ServerConfig;
    app = await buildApp({ config, db, now: () => new Date(time) });
  });
  afterEach(async () => {
    await app.close();
    await db.close();
  });

  const store = (record: HandRecord, source: HandSource = "chain") => statsRepo(db, new Set()).ingestHand(record, source);
  const read = async () => (await app.inject({ method: "GET", url: "/api/recap" })).json().data;

  it("is empty with no hands", async () => {
    expect(await read()).toEqual({ hands: 0, players: 0, largestPot: null });
  });

  it("counts hands and different people, and never a bot among them", async () => {
    await store(hand("1", 100n));
    await store(hand("2", 100n, { players: [addr(2), BOT] }));
    await store(hand("3", 9_000n, { players: [BOT, addr(8)] }));
    await store(hand("4", 100n));
    expect(await read()).toMatchObject({ hands: 4, players: 3 });
  });

  it("leaves out a hand in which only house bots were dealt", async () => {
    const second = addr(10);
    const config = { ...testConfig(), table: { houseBots: new Map([[1, new Set([BOT, second])]]) } } as unknown as ServerConfig;
    await app.close();
    app = await buildApp({ config, db });
    await store(hand("1", 100n));
    await store(hand("2", 9_000n, { players: [BOT, second] }));
    expect(await read()).toEqual({ hands: 1, players: 2, largestPot: { tableNumber: 1, potWei: "100", bigBlindWei: "10" } });
  });

  it("leaves out seeded hands", async () => {
    await store(hand("1", 100n), "seed");
    expect(await read()).toEqual({ hands: 0, players: 0, largestPot: null });
  });

  it("covers the last 24 hours and no more", async () => {
    await store(hand("1", 100n, { ago: 24 * HOUR - MINUTE }));
    await store(hand("2", 9_000n, { ago: 24 * HOUR + MINUTE, players: [addr(3), addr(4)] }));
    expect(await read()).toEqual({ hands: 1, players: 2, largestPot: { tableNumber: 1, potWei: "100", bigBlindWei: "10" } });
  });

  it("takes the largest pot in big blinds, not in chips", async () => {
    await store(hand("1", 1_000n, { table: 2, bigBlind: 100n }));
    await store(hand("2", 500n, { table: 3 }));
    expect((await read()).largestPot).toEqual({ tableNumber: 3, potWei: "500", bigBlindWei: "10" });
  });

  it("takes the later hand of two pots of the same size", async () => {
    await store(hand("1", 200n, { table: 2, ago: MINUTE }));
    await store(hand("2", 400n, { table: 3, ago: 2 * MINUTE, bigBlind: 20n }));
    expect((await read()).largestPot.tableNumber).toBe(2);
  });

  it("counts a hand without a stored pot, and gives it no pot", async () => {
    await store(hand("1", 9_000n));
    await db.exec("update hands set pot_wei = null");
    expect(await read()).toEqual({ hands: 1, players: 2, largestPot: null });
    time += MINUTE;
    await store(hand("2", 100n));
    expect(await read()).toMatchObject({ hands: 2, largestPot: { potWei: "100" } });
  });

  it("gives no name, address, hand id or card", async () => {
    await store(hand("771", 100n));
    const { body } = await app.inject({ method: "GET", url: "/api/recap" });
    expect(body).not.toMatch(/0x|771|hole|board/);
  });

  it("keeps an answer for 30 seconds", async () => {
    expect((await read()).hands).toBe(0);
    await store(hand("1", 100n));
    time += 29_999;
    expect((await read()).hands).toBe(0);
    time += 1;
    expect((await read()).hands).toBe(1);
  });
});

describe("the stored pot", () => {
  it("is the settled pot: what was committed, without the uncalled part", async () => {
    const db = await freshDb();
    try {
      const seats = [
        { seat: 0, owner: addr(1), committed: 100n, payout: 0n, folded: false },
        { seat: 1, owner: addr(2), committed: 160n, payout: 260n, folded: false },
      ];
      const record = toHandRecord(
        {
          handId: "5",
          table: 1,
          endedAt: new Date(),
          bigBlind: 10n,
          boardCount: 5,
          seats,
          actions: [
            { seq: 0, seat: 0, street: 0, kind: "smallBlind", amount: "100", to: "100" },
            { seq: 1, seat: 1, street: 0, kind: "bigBlind", amount: "160", to: "160" },
          ],
          rake: 0n,
          uncalled: 60n,
        },
        "2017:0xab",
      );
      await statsRepo(db, new Set()).ingestHand(record, "chain");
      const result = { uncalled: "60", seats: seats.map((s) => ({ committed: s.committed.toString() })) } as unknown as HandResultView;
      expect(await db.query("select pot_wei::text as pot from hands")).toEqual([{ pot: settledPot(result).toString() }]);
    } finally {
      await db.close();
    }
  });

  it("arrives on a filled table, stays null there, and the previous version can still insert", async () => {
    const dir = await mkdtemp(join(tmpdir(), "tp-migrations-"));
    const db = createDb("pglite:memory");
    const old = (id: string) => db.exec(`insert into hands (hand_id, table_id, ended_at, big_blind_wei, source) values ('${id}', 't', now(), 10, 'chain')`);
    try {
      for (const name of await readdir(MIGRATIONS)) if (name !== POT_COLUMN) await copyFile(join(MIGRATIONS, name), join(dir, name));
      await migrate(db, dir);
      await old("before");
      expect(await migrate(db)).toEqual([POT_COLUMN]);
      await old("after");
      // The previous image runs its own migrations again on a step back: it has nothing to do.
      expect(await migrate(db, dir)).toEqual([]);
      expect(await db.query("select pot_wei from hands")).toEqual([{ pot_wei: null }, { pot_wei: null }]);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("is read through the index on the hands' time, not the whole history", async () => {
    const db = await freshDb();
    try {
      await db.exec(
        `insert into hands (hand_id, table_id, ended_at, big_blind_wei, source)
           select 'h' || n, 't', now() - make_interval(mins => n), 10, 'chain' from generate_series(1, 20000) n;
         insert into player_hand_facts (hand_id, address, ended_at, vpip, pfr, three_bet_opp, three_bet, cbet_opp, cbet,
             agg_postflop, calls_postflop, saw_flop, went_to_showdown, won_at_showdown, won_when_saw_flop, net_wei, net_centi_bb)
           select hand_id, 'a', ended_at, false, false, false, false, false, false, 0, 0, false, false, false, false, 0, 0 from hands;
         analyze;`,
      );
      let asked: { sql: string; params: unknown[] } | undefined;
      const spy: Db = { ...db, query: (sql, params) => ((asked = { sql, params: params ?? [] }), db.query(sql, params)) };
      await statsRepo(spy, new Set()).recap();
      const plan = await db.query<Record<string, string>>(`explain ${asked!.sql}`, asked!.params);
      const text = plan.map((row) => Object.values(row)[0]).join("\n");
      expect(text).toContain("player_hand_facts_ended_at_idx");
      expect(text).not.toMatch(/Seq Scan on (hands|player_hand_facts)/);
    } finally {
      await db.close();
    }
  });
});
