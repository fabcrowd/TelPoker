// PLAN §3.18: the table service's copy of the events, and what a closed table refuses.
import type { ClientBuyInMessage, ClientClaimSeatMessage, EventView } from "@telcoinpoker/shared";
import type { Hex } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { afterEach, describe, expect, it } from "vitest";
import { entryRefusal, EventSchedule } from "../../src/table/schedule";
import { TableLoop } from "../../src/table/tableLoop";
import { setup, until, type PlayerSpec, type Scenario, type SetupOptions } from "./harness";

const MIN = 60_000;
const HOUR = 60 * MIN;
const SIGNATURE = `0x${"11".repeat(65)}` as Hex;

const event = (extra: Partial<EventView> = {}): EventView => ({
  id: 1,
  table: 1,
  kind: "open",
  name: "Friday",
  startsAtMs: Date.UTC(2026, 11, 27, 19, 0),
  closesAtMs: Date.UTC(2026, 11, 27, 18, 0),
  createdAtMs: 0,
  startedAtMs: null,
  finishedAtMs: null,
  calledOffAtMs: null,
  callOffReason: null,
  levelMinutes: null,
  minPlayers: null,
  winner: null,
  results: [],
  ...extra,
});
/** An event that closed the table a moment ago and opens it in an hour. */
const closedNow = (extra: Partial<EventView> = {}): EventView => event({ startsAtMs: Date.now() + HOUR, closesAtMs: Date.now() - 1, ...extra });

describe("the schedule", () => {
  it("keeps the last answer when a read fails, and says when the answer changes", async () => {
    let answer: EventView[] | Error = [closedNow()];
    let changes = 0;
    const warnings: string[] = [];
    const schedule = new EventSchedule({
      read: async () => {
        if (answer instanceof Error) throw answer;
        return answer;
      },
      changed: () => void changes++,
      warn: (_obj, msg) => void warnings.push(msg),
    });
    await schedule.refresh();
    expect(schedule.forTable(1)?.name).toBe("Friday");
    answer = new Error("the database is away");
    await schedule.refresh();
    expect(schedule.forTable(1)?.name).toBe("Friday");
    expect(warnings).toEqual(["reading the events failed"]);
    // The same answer again is no change.
    answer = [...schedule.all()];
    await schedule.refresh();
    expect(changes).toBe(1);
    answer = [];
    await schedule.refresh();
    expect(schedule.forTable(1)).toBeNull();
    expect(changes).toBe(2);
  });

  it("gives a table only what is ahead or running there", async () => {
    let now = 0;
    const list = [
      event({ id: 1, table: 1, calledOffAtMs: 1 }),
      event({ id: 2, table: 1 }),
      event({ id: 3, table: 2, finishedAtMs: 1 }),
    ];
    const schedule = new EventSchedule({ read: async () => list, now: () => now });
    await schedule.refresh();
    expect(schedule.forTable(1)?.id).toBe(2);
    expect(schedule.forTable(2)).toBeNull();
    now = event().startsAtMs;
    expect(schedule.forTable(1)).toBeNull();
  });

  it("reads again on its own until it is stopped", async () => {
    let reads = 0;
    const schedule = new EventSchedule({ read: async () => (reads++, []) });
    schedule.start(5);
    await until(() => reads >= 2, "two reads");
    schedule.stop();
    const after = reads;
    await new Promise((r) => setTimeout(r, 30));
    expect(reads).toBe(after);
  });
});

describe("what a closed table refuses", () => {
  const e = event();

  it("names the opening time, from closing until the opening", () => {
    expect(entryRefusal(e, e.closesAtMs - 1)).toBeNull();
    expect(entryRefusal(e, e.closesAtMs)).toBe("This table opens at 2026-12-27 19:00 UTC. No new players until then.");
    expect(entryRefusal(e, e.startsAtMs - 1)).not.toBeNull();
    expect(entryRefusal(e, e.startsAtMs)).toBeNull();
    expect(entryRefusal(null, 0)).toBeNull();
    expect(entryRefusal({ ...e, calledOffAtMs: 1 }, e.closesAtMs)).toBeNull();
  });

  it("refuses a tournament table at every time until the tournament is over", () => {
    const t = event({ table: 9, kind: "tournament", levelMinutes: 8, minPlayers: 3 });
    for (const now of [0, t.closesAtMs, t.startsAtMs - 10 * MIN, t.startsAtMs]) {
      expect(entryRefusal(t, now)).toContain("tournament");
    }
    expect(entryRefusal({ ...t, startedAtMs: t.startsAtMs }, t.startsAtMs + HOUR)).toContain("tournament");
    expect(entryRefusal({ ...t, finishedAtMs: 1 }, t.startsAtMs)).toBeNull();
  });
});

describe("a table with an event", () => {
  let scenario: Scenario | null = null;
  afterEach(async () => {
    await scenario?.loop.stop(0);
    scenario = null;
  });

  let current: EventView | null = null;
  async function start(specs: PlayerSpec[], options: SetupOptions = {}, bots = false): Promise<Scenario> {
    const bot = privateKeyToAccount(generatePrivateKey());
    const s = setup(specs, { handGapMs: 60_000, event: () => current, ...(bots ? { houseBots: new Set([bot.address.toLowerCase()]) } : {}), ...options });
    scenario = s;
    await s.loop.start();
    return s;
  }
  const buyIn = (s: Scenario, seat: number): ClientBuyInMessage => ({
    type: "buyIn",
    table: 1,
    seat,
    amount: s.ledger.core.config.minBuyIn.toString(),
    nonce: String(seat + 1),
    deadline: Math.floor(Date.now() / 1000) + 3600,
    signature: SIGNATURE,
  });
  const newcomer = () => privateKeyToAccount(generatePrivateKey()).address;
  const named = async () => ({ username: "zed", country: "US" });
  const refusal = { ok: false, code: "REJECTED", message: expect.stringMatching(/opens at .* UTC/) };

  it("refuses a newcomer's buy-in while closed and takes it before and after", async () => {
    current = null;
    const s = await start([{ seat: 0, stack: 1_000n }], { identity: named });
    current = closedNow();
    expect(await s.loop.requestBuyIn(newcomer(), buyIn(s, 1))).toEqual(refusal);
    current = event({ startsAtMs: Date.now() + 2 * HOUR, closesAtMs: Date.now() + HOUR });
    expect(await s.loop.requestBuyIn(newcomer(), buyIn(s, 1))).toEqual({ ok: true });
    current = event({ startsAtMs: Date.now(), closesAtMs: Date.now() - HOUR });
    expect(await s.loop.requestBuyIn(newcomer(), buyIn(s, 2))).toEqual({ ok: true });
    expect(s.loop.state().seats.map((x) => x.seat)).toContain(0);
  });

  it("still refuses after a restart, from the same record", async () => {
    current = closedNow();
    const s = await start([{ seat: 0, stack: 1_000n }], { identity: named });
    await s.loop.stop(0);
    const again = new TableLoop({
      table: 1,
      chain: s.ledger,
      sink: s.sink,
      identity: named,
      handIds: { next: () => 1n },
      event: () => current,
    });
    scenario = { ...s, loop: again };
    await again.start();
    expect(await again.requestBuyIn(newcomer(), buyIn(s, 1))).toEqual(refusal);
    expect(again.state().seats).toHaveLength(1);
    expect(again.state().event).toEqual(current);
  });

  it("lets a player who ran out of chips top up into their held seat, and leaving works", async () => {
    current = closedNow();
    // A stack that cannot pay the fee is paid out between hands, and its seat held for its player.
    const s = await start([{ seat: 0, stack: 1_000n }, { seat: 1, stack: 1n }], { config: { handFee: 5n } });
    const [alice, bob] = s.players as [Scenario["players"][number], Scenario["players"][number]];
    await until(() => s.loop.state().holds?.length === 1, "bob's seat held");
    expect(await s.loop.requestBuyIn(bob.address, buyIn(s, 2))).toEqual(refusal);
    expect(await s.loop.requestBuyIn(bob.address, buyIn(s, 1))).toEqual({ ok: true });
    await until(() => s.loop.state().seats.length === 2, "bob back");
    const leave = { type: "leave" as const, table: 1, nonce: "9", deadline: Math.floor(Date.now() / 1000) + 3600, signature: SIGNATURE };
    expect(await s.loop.requestLeave(alice.address, leave)).toEqual({ ok: true });
  });

  it("refuses a claim of a bot's seat, a vote for a bot, and a bot's buy-in", async () => {
    current = closedNow();
    const bot = privateKeyToAccount(generatePrivateKey());
    const s = await start([{ seat: 0, stack: 1_000n }], { identity: named, houseBots: new Set([bot.address.toLowerCase()]) });
    const claim: ClientClaimSeatMessage = { type: "claimSeat", table: 1, seat: 1 };
    expect(await s.loop.requestClaim(newcomer(), claim)).toEqual(refusal);
    expect(await s.loop.requestBuyIn(bot.address, buyIn(s, 1))).toEqual(refusal);
    const alice = s.players[0]!.address;
    expect(s.loop.startVote(alice, { type: "startVote", table: 1, motion: { kind: "addBot" } })).toEqual(refusal);
    current = null;
    expect(await s.loop.requestBuyIn(bot.address, buyIn(s, 1))).toEqual({ ok: true });
  });

  it("publishes its event on its state when told that it changed", async () => {
    current = null;
    const s = await start([{ seat: 0, stack: 1_000n }]);
    expect(s.loop.state().event).toBeNull();
    current = closedNow();
    s.loop.eventChanged();
    expect(s.sink.lastState().event).toEqual(current);
  });
});
