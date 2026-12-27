// PLAN §3.18: a tournament played by the real table loop on the fake chain, with the real events tables.
import { Phase, TOURNAMENT_TABLES, type EventView } from "@telcoinpoker/shared";
import type { Address } from "viem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../../src/db/types";
import { eventsRepo } from "../../src/repos/events";
import { playersRepo } from "../../src/repos/players";
import { statsRepo } from "../../src/repos/stats";
import { toPlayerStats } from "../../src/stats/ratios";
import type { HandRecord } from "../../src/stats/types";
import { createHandIdGenerator, TableLoop } from "../../src/table/tableLoop";
import { Tournament, type TournamentStore } from "../../src/table/tournament";
import type { ChainSeat, SettledStacks } from "../../src/table/types";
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
    handIds: createHandIdGenerator(),
    options: { ...TEST_LOOP_OPTIONS, offlineGraceMs: 50 },
    tournaments: eventsRepo(db),
    now,
  });
  loops.push(next);
  s.sink.setLoop(next);
  await next.start();
}

const seats = (n: number, strategy = shover): PlayerSpec[] => Array.from({ length: n }, (_, seat) => ({ seat, stack: START, strategy }));
/** Two players who push every chip in and always send this seed: the first hand's pot is split at 29 and not at 1. */
const cards = (n: number): PlayerSpec[] => seats(2).map((p) => ({ ...p, playerSeed: `0x${n.toString(16).padStart(2, "0").repeat(32)}` }));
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
    await repo.startTournament(id, [a, b, c, d].map((x, seat) => ({ address: x, seat, stack: START })), now());
    const seated = [{ seat: 3, owner: d, stack: 50_000n, leaving: false }];
    const tournament = new Tournament(TABLE, repo, {
      now,
      seats: () => seated,
      config: () => ({ ...new FakeLedger().core.config, ...CONFIG }),
      isOnline: () => true,
      offlineSince: () => null,
      voided: async () => false,
      settledSince: async () => [],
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

  /** A tournament already started with these entrants, driven without a loop: `seated` are the chain's seats. */
  async function started(entrants: Address[], options: { store?: Partial<TournamentStore>; offlineSince?: (owner: Address) => number | null } = {}) {
    const id = await plan(0, entrants.length);
    const repo = eventsRepo(db);
    await repo.startTournament(id, entrants.map((x, seat) => ({ address: x, seat, stack: START })), now());
    const seated: ChainSeat[] = entrants.map((owner, seat) => ({ seat, owner, stack: START, leaving: false }));
    const tournament = new Tournament(TABLE, { ...repo, ...options.store }, {
      now,
      seats: () => seated,
      config: () => ({ ...new FakeLedger().core.config, ...CONFIG }),
      isOnline: (owner) => options.offlineSince?.(owner) == null,
      offlineSince: options.offlineSince ?? (() => null),
      voided: async () => false,
      settledSince: async () => [],
      close: async (due) => void seated.splice(0, seated.length, ...seated.filter((s) => !due(s))),
      serial: (fn) => fn(),
      warn: () => undefined,
    });
    await tournament.read();
    const settle = (handId: bigint, rows: [Address, bigint, bigint][]) =>
      tournament.noteHand(handId, rows.map(([owner, stack, stackAfter]) => ({ owner, stack, stackAfter })));
    return { id, repo, seated, tournament, settle };
  }
  const owners = (...letters: string[]) => letters.map((x) => `0x${x.repeat(40)}` as Address);

  it("keeps the stacks it could not write, and places nobody before they are written", async () => {
    const [a, b, c] = owners("a", "b", "c") as [Address, Address, Address];
    const repo = eventsRepo(db);
    let failures = 2;
    const t = await started([a, b, c], {
      store: { noteHand: (...args) => (failures-- > 0 ? Promise.reject(new Error("down")) : repo.noteHand(...args)) },
    });
    await t.settle(7n, [[a, START, 0n], [b, START, 20_000n]]);
    t.seated.splice(0, 1); // the busted seat is gone from the chain
    await t.tournament.step();
    expect(await places()).toEqual([]);
    expect(t.tournament.mayDeal()).toBe(false);
    await t.tournament.step();
    expect(await places()).toEqual([[a, 3, "out_of_chips", "0"]]);
    expect(t.tournament.mayDeal()).toBe(true);
  });

  /** A new process over the same database: what it finds settled on the chain, and which seats are still there. */
  function reborn(id: Awaited<ReturnType<typeof started>>, settledSince: (after: bigint) => Promise<SettledStacks[]>) {
    return new Tournament(TABLE, id.repo, {
      now,
      seats: () => id.seated,
      config: () => ({ ...new FakeLedger().core.config, ...CONFIG }),
      isOnline: () => true,
      offlineSince: () => null,
      voided: async () => false,
      settledSince: (after) => settledSince(after),
      close: async (due) => void id.seated.splice(0, id.seated.length, ...id.seated.filter((s) => !due(s))),
      serial: (fn) => fn(),
      warn: () => undefined,
    });
  }

  it("takes a hand it never stored from the chain, so a bust does not read as having left", async () => {
    const [a, b, c] = owners("a", "b", "c") as [Address, Address, Address];
    const t = await started([a, b, c]);
    await t.settle(7n, [[a, START, START], [b, START, START], [c, START, START]]);
    // Hand 8 settled on the chain and was never stored: C lost everything, and the seat is gone.
    t.seated.splice(2);
    const rows = [[a, START, 20_000n], [c, START, 0n]] as const;
    let answers = false;
    const asked: bigint[] = [];
    const next = reborn(t, async (after) => {
      asked.push(after);
      if (!answers) throw new Error("the chain does not answer");
      return [{ handId: 8n, rows: rows.map(([owner, stack, stackAfter]) => ({ owner, stack, stackAfter })) }];
    });
    await next.step();
    expect(await places()).toEqual([]);
    expect(next.mayDeal()).toBe(false);
    answers = true;
    await next.step();
    expect(await places()).toEqual([[c, 3, "out_of_chips", "0"]]);
    expect(asked).toEqual([7n, 7n]);
    expect((await t.repo.tournament(TABLE))?.entrants.find((e) => e.address === a)).toMatchObject({ handId: "8", stackAfter: 20_000n });
  });

  it("names the right winner when the database was down at the last hand, the winner left and the server restarted", async () => {
    await plan(0, 2);
    const repo = eventsRepo(db);
    // Known cards: with the database down only one hand is dealt, so a split pot would leave nobody out.
    const s = table(cards(1), { handIdNow: Date.now, tournaments: { ...repo, noteHand: () => Promise.reject(new Error("down")) } });
    await s.loop.start();
    await until(() => s.sink.results().length > 0 && [...s.ledger.core.hands.values()].some((h) => h.engine.stacks.some((x) => x === 0n)), "a bust", 20_000);
    await s.loop.stop(0);
    expect(await places()).toEqual([]);
    const winner = [...s.ledger.core.seats.values()].find((x) => x.stack > 0n)!;
    s.ledger.externalLeave(winner.seat);
    await restart(s);
    const id = (await read()).id;
    await untilAsync(() => finished(id), "the tournament's end");
    const won = winner.owner.toLowerCase();
    const lost = s.players.map(address).find((a) => a !== won) as string;
    expect(await places()).toEqual([
      [won, 1, "won", (START * 2n).toString()],
      [lost, 2, "out_of_chips", "0"],
    ]);
    conserved(s, 2);
  }, 60_000);

  it("writes what it still holds when it stops and the database is back", async () => {
    await plan(0, 2);
    const repo = eventsRepo(db);
    let down = true;
    const s = table(seats(2), { handIdNow: Date.now, tournaments: { ...repo, noteHand: (...args) => (down ? Promise.reject(new Error("down")) : repo.noteHand(...args)) } });
    await s.loop.start();
    await until(() => s.sink.results().length > 0, "a settled hand", 20_000);
    down = false;
    await s.loop.stop(0);
    const stored = await db.query<{ n: number }>("select count(*)::int as n from tournament_entrants where hand_id is not null");
    expect(stored[0]?.n).toBe(2);
  }, 30_000);

  it("plays on after a split pot that was held back by a database that was down", async () => {
    const id = await plan(0, 2);
    const repo = eventsRepo(db);
    let down = true;
    const s = table(cards(29), { handIdNow: Date.now, tournaments: { ...repo, noteHand: (...args) => (down ? Promise.reject(new Error("down")) : repo.noteHand(...args)) } });
    await s.loop.start();
    await until(() => s.sink.results().length > 0, "the split hand", 20_000);
    expect([...s.ledger.core.seats.values()].map((x) => x.stack)).toEqual([START, START]);
    await new Promise((r) => setTimeout(r, 200));
    expect(s.ledger.core.hands.size).toBe(1);
    expect(await places()).toEqual([]);
    down = false;
    await untilAsync(() => finished(id), "the tournament's end");
    expect(s.ledger.core.hands.size).toBeGreaterThan(1);
    expect((await places()).map(([, place, reason, chips]) => [place, reason, chips])).toEqual([
      [1, "won", (START * 2n).toString()],
      [2, "out_of_chips", "0"],
    ]);
    conserved(s, 2);
  }, 60_000);

  it("never lets an earlier hand's late write replace a later one's", async () => {
    const [a, b] = owners("a", "b") as [Address, Address];
    const t = await started([a, b]);
    await t.repo.noteHand(t.id, "12", [{ address: a, stack: 5n, stackAfter: 6n }]);
    await t.repo.noteHand(t.id, "9", [{ address: a, stack: 1n, stackAfter: 2n }]);
    expect((await t.repo.tournament(TABLE))?.entrants.find((e) => e.address === a)).toMatchObject({ handId: "12", stack: 5n, stackAfter: 6n });
  });

  it("sends the settle when the database never answers the note", async () => {
    await plan(0, 2);
    const repo = eventsRepo(db);
    const s = table(seats(2), { tournaments: { ...repo, noteHand: () => new Promise<void>(() => undefined) } });
    await s.loop.start();
    await until(() => s.sink.results().length > 0, "a settled hand", 6_000);
    expect(s.sink.results()[0]?.voided).toBe(false);
    await new Promise((r) => setTimeout(r, 100));
    expect(await places()).toEqual([]);
  }, 20_000);

  // Both offline, both removed before one step. Who was online later wins, then the lower seat.
  it.each([
    ["who was online later", { a: 1_000, b: 2_000 }, "b"],
    ["the lower seat", { a: 1_000, b: 1_000 }, "a"],
  ] as const)("has exactly one winner when the last go together: %s", async (_what, since, winner) => {
    const [a, b] = owners("a", "b") as [Address, Address];
    const t = await started([a, b], { offlineSince: (owner) => (owner === a ? since.a : since.b) });
    await t.tournament.removing(a);
    await t.tournament.removing(b);
    t.seated.splice(0);
    await t.tournament.step();
    const [first, second] = winner === "a" ? [a, b] : [b, a];
    expect(await places()).toEqual([
      [first, 1, "won", START.toString()],
      [second, 2, "removed", START.toString()],
    ]);
    expect(await finished(t.id)).toBe(true);
  });

  it("gives the win to the most chips of those who go last together, and equal others share a place", async () => {
    const [a, b, c] = owners("a", "b", "c") as [Address, Address, Address];
    const t = await started([a, b, c]);
    await t.settle(7n, [[a, START, 8_000n], [b, START, 14_000n], [c, START, 8_000n]]);
    t.seated.splice(0);
    await t.tournament.step();
    expect(await places()).toEqual([
      [b, 1, "won", "14000"],
      [a, 2, "left", "8000"],
      [c, 2, "left", "8000"],
    ]);
  });

  it("removes a seat that was bought after the start, and deals it no hand", async () => {
    const id = await plan(0, 2);
    const s = table(seats(3, callStation));
    const [alice, bob, late] = s.players as [TestPlayer, TestPlayer, TestPlayer];
    await eventsRepo(db).startTournament(id, [alice, bob].map((p) => ({ address: address(p), seat: p.spec.seat, stack: START })), now());
    await s.loop.start();
    await until(() => s.ledger.core.hands.size > 0, "the first hand");
    expect(s.ledger.core.lobby.get(address(late))).toBe(START);
    expect([...s.ledger.core.seats.keys()]).toEqual([0, 1]);
    expect([...s.ledger.core.hands.values()][0]?.snapshot.owners).not.toContain(late.address);
    expect(late.inbox.some((m) => JSON.stringify(m).includes("had started before you sat down"))).toBe(true);
    expect(await places()).toEqual([]);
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
    await eventsRepo(db).startTournament(id, s.players.map((p) => ({ address: address(p), seat: p.spec.seat, stack: START })), now());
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
    // No votes in the state, so the page offers none; a host is refused too: the blinds go by the clock alone.
    expect(s.loop.state().votes).toBeUndefined();
    const host = address(s.players[0] as TestPlayer) as Address;
    for (const act of [{ kind: "raiseBlinds", level: 7 }, { kind: "resetBlinds", level: 7 }, { kind: "addBot" }] as const) {
      expect(s.loop.hostAct(host, { type: "hostAct", table: TABLE, act })).toMatchObject({ ok: false, message: "The host does not act at a tournament table." });
    }
    expect(s.ledger.core.config.bigBlind).toBe(6_400n);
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
    const holder = s.players.map(address).find((a) => s.ledger.core.lobby.get(a) === START * 2n) as string;
    const other = s.players.map(address).find((a) => a !== holder) as string;
    expect(await places()).toEqual([
      [holder, 1, "won", (START * 2n).toString()],
      [other, 2, "out_of_chips", "0"],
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
    // Two of them are gone when the new process comes up: the hand is voided, so everybody has the start stack again.
    const [alice, bob, carol] = s.players as [TestPlayer, TestPlayer, TestPlayer];
    alice.online = false;
    bob.online = false;
    await restart(s);
    await untilAsync(() => finished(id), "the tournament's end");
    expect([...s.ledger.core.hands.keys()]).toHaveLength(1);
    expect((await s.ledger.handStatus([...s.ledger.core.hands.keys()][0] as bigint)).phase).toBe(Phase.Voided);
    expect(await places()).toEqual([
      [address(carol), 1, "won", START.toString()],
      ...[address(alice), address(bob)].sort().map((a) => [a, 2, "removed", START.toString()]),
    ]);
    conserved(s, 3);
  }, 60_000);
});
