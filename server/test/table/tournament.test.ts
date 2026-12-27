// PLAN §3.18: a tournament played by the real table loop on the fake chain, with the real events tables.
import { TOURNAMENT_TABLES, type EventView } from "@telcoinpoker/shared";
import type { Address } from "viem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../../src/db/types";
import { eventsRepo } from "../../src/repos/events";
import { playersRepo } from "../../src/repos/players";
import { statsRepo } from "../../src/repos/stats";
import { toPlayerStats } from "../../src/stats/ratios";
import type { HandRecord } from "../../src/stats/types";
import { createHandIdGenerator, TableLoop } from "../../src/table/tableLoop";
import { Tournament } from "../../src/table/tournament";
import { addr, freshDb } from "../helpers";
import { FakeLedger } from "./fakeLedger";
import { callStation, setup, shover, TEST_LOOP_OPTIONS, until, type PlayerSpec, type Scenario, type TestPlayer } from "./harness";

const TABLE = TOURNAMENT_TABLES[0] as number;
const MIN = 60_000;
const START = 10_000n;
const CONFIG = { smallBlind: 50n, bigBlind: 100n, minBuyIn: START, maxBuyIn: 200_000n, rakeBps: 0, rakeCap: 0n };

let db: Db;
let offset = 0;
const now = () => Date.now() + offset;
const loops: TableLoop[] = [];

beforeEach(async () => {
  db = await freshDb();
  offset = 0;
});
afterEach(async () => {
  for (const loop of loops.splice(0)) await loop.stop(0);
  await db.close();
});

/** A tournament that starts `inMs` from now; seats are open within ten minutes of it. */
async function plan(inMs = 0, minPlayers = 3): Promise<number> {
  const at = now();
  const event = await eventsRepo(db).plan({ table: TABLE, kind: "tournament", name: "Cup", startsAtMs: at + Math.max(inMs, 1), createdBy: "admin", minPlayers, levelMinutes: 5 }, at);
  return event.id;
}

const read = async (): Promise<EventView> => (await eventsRepo(db).list(now()))[0] as EventView;

const places = async (): Promise<[string, number, string, string][]> => {
  const rows = await db.query<{ address: string; place: number; reason: string; chips: string }>(
    "select address, place, reason, chips::text as chips from tournament_results order by place, address",
  );
  return rows.map((r) => [r.address, r.place, r.reason, r.chips]);
};

function table(specs: PlayerSpec[], options: Parameters<typeof setup>[1] = {}): Scenario {
  const s = setup(specs, { table: TABLE, config: CONFIG, now, tournaments: eventsRepo(db), offlineGraceMs: 50, ...options });
  loops.push(s.loop);
  return s;
}

/** A new process over the same chain and database, with the same pages connected. */
async function restart(s: Scenario): Promise<void> {
  const next = new TableLoop({
    table: TABLE,
    chain: s.ledger.fork(),
    sink: s.sink,
    identity: async () => ({ username: "player", country: "US" }),
    handIds: createHandIdGenerator(() => 2_000_000),
    options: { ...TEST_LOOP_OPTIONS, offlineGraceMs: 50 },
    tournaments: eventsRepo(db),
    now,
  });
  loops.push(next);
  s.sink.setLoop(next);
  await next.start();
}

const seats = (n: number, strategy = shover): PlayerSpec[] => Array.from({ length: n }, (_, seat) => ({ seat, stack: START, strategy }));
const address = (p: TestPlayer): string => p.address.toLowerCase();
const finished = async (id: number): Promise<boolean> =>
  (await db.query<{ done: boolean }>("select finished_at is not null as done from table_events where id = $1", [id]))[0]?.done === true;

async function untilAsync(condition: () => Promise<boolean>, label: string, timeoutMs = 30_000): Promise<void> {
  const start = Date.now();
  while (!(await condition())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for: ${label}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Every chip is in a seat or a lobby balance: nothing was made, lost or paid to anybody else. */
const conserved = (s: Scenario, players: number) => expect(s.ledger.totalChips()).toBe(START * BigInt(players));

describe("a tournament", () => {
  it("plays six players to one winner, places everybody once and returns every chip", async () => {
    const id = await plan();
    const s = table(seats(6));
    await s.loop.start();
    await untilAsync(() => finished(id), "the tournament's end");
    const result = await places();
    expect(result).toHaveLength(6);
    expect(new Set(result.map((r) => r[0])).size).toBe(6);
    expect(result[0]).toEqual([expect.any(String), 1, "won", (START * 6n).toString()]);
    expect(result.slice(1).every((r) => r[2] === "out_of_chips" && r[3] === "0" && r[1] > 1)).toBe(true);
    expect((await read()).startedAtMs).not.toBeNull();
    // The winner's seat was closed to their own lobby balance.
    expect(s.ledger.core.seats.size).toBe(0);
    expect(s.ledger.core.lobby.get(result[0]?.[0] as string)).toBe(START * 6n);
    conserved(s, 6);
  }, 60_000);

  it("places three who go out in one hand by their stacks at its start, equal stacks sharing", async () => {
    const id = await plan(0, 4);
    const repo = eventsRepo(db);
    const [a, b, c, d] = ["a", "b", "c", "d"].map((x) => `0x${x.repeat(40)}`) as [Address, Address, Address, Address];
    await repo.startTournament(id, [a, b, c, d].map((x) => ({ address: x, stack: START })), now());
    const seated = [{ seat: 3, owner: d, stack: 50_000n, leaving: false }];
    const tournament = new Tournament(TABLE, repo, {
      now,
      seats: () => seated,
      config: () => ({ ...new FakeLedger().core.config, ...CONFIG }),
      isOnline: () => true,
      voided: async () => false,
      close: async () => void seated.splice(0),
      serial: (fn) => fn(),
      warn: () => undefined,
    });
    await tournament.read();
    const stacks: [Address, bigint, bigint][] = [[a, 10_000n, 0n], [b, 20_000n, 0n], [c, 10_000n, 0n], [d, 10_000n, 50_000n]];
    await tournament.noteHand(7n, stacks.map(([owner, stack, stackAfter]) => ({ owner, stack, stackAfter })));
    await tournament.step();
    await tournament.step(); // the same hand a second time, as after a restart
    expect(await places()).toEqual([
      [d, 1, "won", "50000"],
      [b, 2, "out_of_chips", "0"],
      [a, 3, "out_of_chips", "0"],
      [c, 3, "out_of_chips", "0"],
    ]);
    expect(await finished(id)).toBe(true);
  });

  it("takes nobody outside the seating time, and only the start stack inside it", async () => {
    const s = table([], { identity: async () => ({ username: "newcomer", country: "US" }) });
    const owner: Address = "0x00000000000000000000000000000000000000aa";
    const buyIn = (amount: bigint) =>
      s.loop.requestBuyIn(owner, { type: "buyIn", table: TABLE, seat: 0, amount: amount.toString(), deadline: 9_999_999_999, nonce: "1", signature: "0x00" });
    await s.loop.start();
    expect(await buyIn(START)).toMatchObject({ ok: false, message: expect.stringContaining("tournament") });
    await plan(60 * MIN);
    await untilAsync(async () => {
      const reply = await buyIn(START);
      return !reply.ok && reply.message.includes("Seats open");
    }, "the planned event to be read");
    offset = 55 * MIN;
    await untilAsync(async () => {
      const reply = await buyIn(START + 1n);
      return !reply.ok && reply.message.includes("smallest buy-in");
    }, "the seating time");
  });

  it("takes no house bot at any time", async () => {
    const bot: Address = "0x00000000000000000000000000000000000000bb";
    await plan();
    const s = table([], { identity: async () => ({ username: "bot", country: "US" }), houseBots: new Set([bot]) });
    await s.loop.start();
    const reply = await s.loop.requestBuyIn(bot, { type: "buyIn", table: TABLE, seat: 0, amount: START.toString(), deadline: 9_999_999_999, nonce: "1", signature: "0x00" });
    expect(reply).toMatchObject({ ok: false, message: expect.stringContaining("no house bots") });
  });

  it("marks the operator's own seats for the table list only", async () => {
    const s = table(seats(2), {
      identity: async (owner) => ({ username: "p", country: "US", ...(owner === s.players[1]?.address ? { staff: true as const } : {}) }),
    });
    await s.loop.start();
    expect([...s.loop.staffSeats()]).toEqual([1]);
    expect(JSON.stringify(s.loop.state())).not.toContain("staff");
  });

  it("counts its hands for neither the leaderboard nor big blinds per 100", async () => {
    const stats = statsRepo(db, new Set());
    const [winner, loser] = [addr(1), addr(2)];
    await playersRepo(db).createProfile(winner, "Winner", "US");
    const hand = (handId: string, tableId: string): HandRecord => ({
      handId,
      tableId,
      endedAt: new Date(),
      bigBlindWei: 100n,
      lastStreetDealt: "preflop",
      seats: [{ seat: 0, player: loser }, { seat: 1, player: winner }],
      actions: [
        { street: "preflop", seat: 0, type: "postSmallBlind", amountWei: 50n },
        { street: "preflop", seat: 1, type: "postBigBlind", amountWei: 100n },
        { street: "preflop", seat: 0, type: "fold", amountWei: 0n },
      ],
      showdownSeats: [],
      results: [
        { seat: 0, committedWei: 50n, collectedWei: 0n },
        { seat: 1, committedWei: 100n, collectedWei: 150n },
      ],
      rakeWei: 0n,
    });
    await stats.ingestHand(hand("cup", `ledger:${TABLE}`), "chain");
    expect(await stats.leaderboard("net", "all", 10)).toEqual([]);
    expect(toPlayerStats(await stats.playerSums(winner, "all"))).toMatchObject({ hands: 1, bb100: null });
    await stats.ingestHand(hand("cash", "ledger:1"), "chain");
    expect(toPlayerStats(await stats.playerSums(winner, "all"))).toMatchObject({ hands: 2, bb100: 50 });
    expect(await stats.leaderboard("net", "all", 10)).toMatchObject([{ username: "Winner" }]);
  });

  it("deals no hand before its time", async () => {
    await plan(60 * MIN);
    offset = 55 * MIN;
    const s = table(seats(3, callStation));
    await s.loop.start();
    await new Promise((r) => setTimeout(r, 200));
    expect(s.ledger.core.hands.size).toBe(0);
    expect((await read()).startedAtMs).toBeNull();
    offset = 61 * MIN;
    await until(() => s.ledger.core.hands.size > 0, "the first hand");
    expect((await read()).startedAtMs).not.toBeNull();
  });

  it("is called off with too few players, and every seat goes back to its owner", async () => {
    await plan();
    const s = table(seats(2));
    await s.loop.start();
    await new Promise((r) => setTimeout(r, 100));
    expect(s.ledger.core.hands.size).toBe(0);
    offset = 11 * MIN;
    await until(() => s.ledger.core.seats.size === 0, "the seats to be closed");
    expect((await read()).calledOffAtMs).not.toBeNull();
    for (const p of s.players) expect(s.ledger.core.lobby.get(address(p))).toBe(START);
    expect(s.players[0]?.inbox.some((m) => JSON.stringify(m).includes("not enough players"))).toBe(true);
    conserved(s, 2);
  });

  it("after a restart places one who left as left, and one who is offline as removed", async () => {
    const id = await plan();
    const s = table(seats(3, callStation));
    const [alice, bob, carol] = s.players as [TestPlayer, TestPlayer, TestPlayer];
    await eventsRepo(db).startTournament(id, s.players.map((p) => ({ address: address(p), stack: START })), now());
    // While the server was down alice left from her wallet, and bob closed his page.
    s.ledger.externalLeave(0);
    bob.online = false;
    offset = MIN;
    await s.loop.start();
    await untilAsync(() => finished(id), "the tournament's end");
    expect(await places()).toEqual([
      [address(carol), 1, "won", START.toString()],
      [address(bob), 2, "removed", START.toString()],
      [address(alice), 3, "left", START.toString()],
    ]);
    expect(s.ledger.core.hands.size).toBe(0);
    conserved(s, 3);
  }, 60_000);

  it("raises the blinds by the clock, jumps to the right level and stops at what the table allows", async () => {
    await plan();
    const s = table(seats(3, callStation), { config: { ...CONFIG, actTimeout: 3_600 } });
    await s.loop.start();
    await until(() => s.ledger.core.hands.size > 0, "the first hand");
    expect(s.ledger.core.config.bigBlind).toBe(100n);
    offset = 16 * MIN; // three levels of five minutes have passed
    await until(() => s.ledger.core.config.bigBlind === 800n, "level 3", 20_000);
    offset = 500 * MIN;
    await until(() => s.ledger.core.config.bigBlind === 6_400n, "the top level", 20_000);
    expect(s.loop.state().votes?.blinds).toBe("fixed");
  }, 60_000);

  it("is finished by a restart after the last hand, with the bust told from the leaver", async () => {
    const id = await plan(0, 2);
    const repo = eventsRepo(db);
    // The database takes the start and the hands' stacks, then fails before any place is written.
    const s = table(seats(2), { tournaments: { ...repo, writeResults: () => Promise.reject(new Error("down")) } });
    await s.loop.start();
    await until(() => [...s.ledger.core.seats.values()].some((x) => x.stack === 0n), "a bust", 20_000);
    await s.loop.stop(0);
    expect(await places()).toEqual([]);
    await restart(s);
    await untilAsync(() => finished(id), "the tournament's end");
    expect((await places()).map((r) => [r[1], r[2], r[3]])).toEqual([
      [1, "won", (START * 2n).toString()],
      [2, "out_of_chips", "0"],
    ]);
    conserved(s, 2);
  }, 60_000);

  it("voids or resumes a hand a restart interrupted, and plays on to the end", async () => {
    const id = await plan();
    const s = table(seats(3).map((p) => ({ ...p, silentAction: true })), { config: { ...CONFIG, actTimeout: 2, settleTimeout: 2 } });
    await s.loop.start();
    await until(() => s.loop.state().hand?.turn != null, "a player on the clock");
    s.ledger.hang = true; // the old process is dead
    loops.splice(loops.indexOf(s.loop), 1);
    for (const p of s.players) Object.assign(p.spec, { silentAction: false });
    await restart(s);
    await untilAsync(() => finished(id), "the tournament's end");
    expect(await places()).toHaveLength(3);
    conserved(s, 3);
  }, 60_000);
});
