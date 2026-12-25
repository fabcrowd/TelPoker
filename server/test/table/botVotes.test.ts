// Players vote house bots in and out: how many bots are wanted, seats kept for a bot, and what the server refuses.
import type { Address } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VOTE_MS } from "../../src/table/votes";
import { setup, TestPlayer, until, type PlayerSpec, type Scenario, type SetupOptions } from "./harness";

const open: Scenario[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const s of open.splice(0)) await s.loop.stop(0);
});

interface Table extends Scenario {
  at: (i: number) => Address;
  /** The table's house bots that are not seated at the start. */
  spare: TestPlayer[];
  newcomer: (name: string) => TestPlayer;
}

interface Shape extends SetupOptions {
  /** How many people sit, from seat 0. */
  people?: number;
  /** How many house bots sit, after the people. */
  seated?: number;
  /** How many house bots the table has in all. */
  max?: number;
  seats?: number;
}

/** No hand ever opens: the seated bots, or else the second person, are never online enough for one. */
async function table({ people = 1, seated = 0, max = 5, seats = 6, ...options }: Shape = {}): Promise<Table> {
  const houseBots = new Set<string>();
  const names = new Map<string, string>();
  let players: ReadonlyMap<string, TestPlayer> = new Map();
  const specs: PlayerSpec[] = Array.from({ length: people + seated }, (_, seat) => ({ seat, stack: 5_000n, silentSeed: true, silentAction: true }));
  const s = setup(specs, {
    offlineGraceMs: 3_600_000,
    ...options,
    config: { maxSeats: seats, ...options.config },
    houseBots,
    identity: async (owner) => {
      const username = names.get(owner.toLowerCase()) ?? players.get(owner.toLowerCase())?.name;
      return username === undefined ? null : { username, country: "US" };
    },
  });
  players = s.sink.players;
  open.push(s);
  const at = (i: number): Address => s.players[i]?.address as Address;
  const newcomer = (name: string): TestPlayer => {
    const p = new TestPlayer({ seat: -1, stack: 0n, silentSeed: true, silentAction: true }, name, { sink: s.sink });
    s.sink.players.set(p.address.toLowerCase(), p);
    s.ledger.core.lobby.set(p.address.toLowerCase(), 1_000n);
    s.ledger.core.keys.set(p.address.toLowerCase(), p.session.address);
    return p;
  };
  for (let i = people; i < people + seated; i++) {
    houseBots.add(at(i).toLowerCase());
    (s.players[i] as TestPlayer).online = false;
  }
  const spare = Array.from({ length: max - seated }, (_, i) => newcomer(`bot${i}`));
  for (const p of spare) houseBots.add(p.address.toLowerCase());
  // Without a seated bot, one person offline keeps the table from dealing.
  if (seated === 0 && people > 1) s.sink.isOnline = (owner) => s.sink.players.get(owner.toLowerCase())?.online === true;
  if (seated === 0 && people > 1) s.ledger.openHand = () => new Promise(() => undefined);
  await s.loop.start();
  return { ...s, at, spare, newcomer };
}

const deadline = (): number => Math.floor(Date.now() / 1000) + 3600;
const sig = `0x${"11".repeat(65)}` as const;
const buyIn = (s: Table, who: TestPlayer | Address, seat: number) =>
  s.loop.requestBuyIn(typeof who === "string" ? who : who.address, { type: "buyIn", table: 1, seat, amount: "200", nonce: "7", deadline: deadline(), signature: sig });
const add = (s: Table, seat?: number, by = 0) =>
  s.loop.startVote(s.at(by), { type: "startVote", table: 1, motion: { kind: "addBot", ...(seat === undefined ? {} : { seat }) } });
const remove = (s: Table, seat: number, by = 0) => s.loop.startVote(s.at(by), { type: "startVote", table: 1, motion: { kind: "removeBot", seat } });
const yes = (s: Table, by: number) => s.loop.castVote(s.at(by), { type: "castVote", table: 1, voteId: s.loop.state().votes?.addOpen?.id as string, yes: true });
const bots = (s: Table) => s.loop.state().bots;
const sits = (s: Table, seat: number): boolean => s.loop.state().seats.some((x) => x.seat === seat);
const rejected = (message: string) => ({ ok: false, code: "REJECTED", message });
const NOT_WANTED = "No more house bots are wanted at this table.";
const KEPT = "That seat is kept for a bot.";

describe("how many bots are wanted", () => {
  it("starts at two, or at the table's bots when it has fewer", async () => {
    const s = await table();
    expect(bots(s)).toEqual({ max: 5, wanted: 2, seats: [] });
    expect(s.loop.state().houseBots).toBe(2);
    const one = await table({ max: 1 });
    expect(bots(one)).toEqual({ max: 1, wanted: 1, seats: [] });
  });

  it("is never more than the seats people leave", async () => {
    const s = await table({ seats: 2 });
    expect(bots(s)?.wanted).toBe(1);
  });

  it("goes up with an add vote, at once for a person alone, and down with a remove vote", async () => {
    const s = await table({ seated: 2 });
    expect(add(s)).toEqual({ ok: true });
    expect(s.loop.state().votes?.addLast).toMatchObject({ passed: true, bot: null, motion: { kind: "addBot" } });
    expect(bots(s)?.wanted).toBe(3);
    expect(s.loop.state().houseBots).toBe(3);
    expect(remove(s, 1)).toEqual({ ok: true });
    await until(() => !sits(s, 1), "the bot to go");
    expect(bots(s)?.wanted).toBe(2);
  });

  it.each([2, 3])("needs a majority of %i people", async (people) => {
    const s = await table({ people, seated: 1 });
    expect(add(s)).toEqual({ ok: true });
    expect(s.loop.state().votes?.addOpen).toMatchObject({ needed: 2, bot: null });
    // A page from before this vote reads `open` and `last`: it would take an add vote there for a vote on the blinds.
    expect([s.loop.state().votes?.open, s.loop.state().votes?.last]).toEqual([null, null]);
    expect(bots(s)?.wanted).toBe(2);
    expect(yes(s, 1)).toEqual({ ok: true });
    expect(bots(s)?.wanted).toBe(3);
  });

  it("starts at the bots that sit after a restart", async () => {
    const s = await table({ seated: 4 });
    expect(bots(s)?.wanted).toBe(4);
    expect(remove(s, 1)).toEqual({ ok: true });
    await until(() => !sits(s, 1), "the bot to go");
    expect(bots(s)?.wanted).toBe(3);
  });

  it("marks the seat of a voted-out bot until it is gone", async () => {
    const s = await table({ seated: 1 });
    // The removal waits, so the state between the vote and the chain can be read.
    const release = s.ledger.holdWrites();
    remove(s, 1);
    expect(s.sink.lastState().seats.find((x) => x.seat === 1)).toMatchObject({ votedOut: true, leaving: false });
    release();
    await until(() => !sits(s, 1), "the bot to go");
  });

  it("bans no voted-out bot: after an add vote it may sit again", async () => {
    const s = await table({ seated: 2, max: 2 });
    remove(s, 1);
    await until(() => !sits(s, 1), "the first to go");
    expect(s.loop.state().votes?.botsOut).toEqual([]);
    expect(await buyIn(s, s.at(1), 1)).toEqual(rejected(NOT_WANTED));
    expect(add(s)).toEqual({ ok: true });
    expect(bots(s)?.wanted).toBe(2);
    expect(await buyIn(s, s.at(1), 1)).toEqual({ ok: true });
  });

  it("removes no bot when a person sits, and comes back up when the person goes", async () => {
    const s = await table({ seats: 4, seated: 2 });
    add(s);
    expect(bots(s)?.wanted).toBe(3);
    const eve = s.newcomer("eve");
    s.ledger.seatPlayer(3, eve.address, 5_000n, eve.session.address);
    await until(() => sits(s, 3), "a second person");
    expect([bots(s)?.wanted, sits(s, 1), sits(s, 2)]).toEqual([2, true, true]);
    s.ledger.externalLeave(3);
    await until(() => !sits(s, 3), "the second person to go");
    expect(bots(s)?.wanted).toBe(3);
  });
});

describe("refusals of an add vote", () => {
  it("at a players-only table", async () => {
    const s = await table({ max: 0 });
    expect(bots(s)).toEqual({ max: 0, wanted: 0, seats: [] });
    expect(add(s)).toEqual(rejected("This table is for players only."));
  });

  it("when the seats people leave hold no more bots", async () => {
    const s = await table({ people: 2, seated: 1, seats: 4 });
    expect(add(s)).toEqual(rejected("No seat is free."));
  });

  it("when every bot is seated or on its way", async () => {
    const s = await table({ max: 2 });
    expect(add(s)).toEqual(rejected("Every bot of this table is already at the table or on its way."));
  });

  it("when the bots on their way fill the table", async () => {
    const s = await table({ seats: 3 });
    expect(bots(s)?.wanted).toBe(2);
    expect(add(s)).toEqual(rejected("No seat is free."));
  });

  it("for a seat that is taken or does not exist", async () => {
    const s = await table({ seated: 1 });
    expect(add(s, 0)).toEqual(rejected("That seat is not free."));
    expect(add(s, 1)).toEqual(rejected("That seat is not free."));
    expect(add(s, 8)).toEqual(rejected("No such seat."));
  });

  it("from somebody who does not sit", async () => {
    const s = await table();
    expect(s.loop.startVote(s.newcomer("eve").address, { type: "startVote", table: 1, motion: { kind: "addBot" } })).toMatchObject({ ok: false, code: "NOT_SEATED" });
  });
});

describe("a seat kept for a bot", () => {
  it("refuses a person and another bot, and is given up when the bot buys into it", async () => {
    const s = await table({ seated: 2 });
    expect(add(s, 4)).toEqual({ ok: true });
    expect(bots(s)).toEqual({ max: 5, wanted: 3, seats: [4] });
    expect(await buyIn(s, s.newcomer("eve"), 4)).toEqual(rejected(KEPT));
    expect(await buyIn(s, s.spare[0] as TestPlayer, 5)).toEqual(rejected("The open place for a bot is at the seat kept for it."));
    expect(await buyIn(s, s.spare[0] as TestPlayer, 4)).toEqual({ ok: true });
    expect(bots(s)?.seats).toEqual([]);
  });

  it("stays kept when the bot's buy-in into it is refused by the chain", async () => {
    const s = await table({ seated: 2 });
    add(s, 4);
    s.ledger.core.failNext.add("buyIn");
    expect(await buyIn(s, s.spare[0] as TestPlayer, 4)).toEqual({ ok: true });
    await until(() => s.loop.state().pending.length === 0, "the refusal");
    expect(bots(s)?.seats).toEqual([4]);
    expect(await buyIn(s, s.newcomer("eve"), 4)).toEqual(rejected(KEPT));
  });

  it("is not free for another add vote", async () => {
    const s = await table();
    add(s, 4);
    expect(add(s, 4)).toEqual(rejected("That seat is not free."));
  });

  it("is free again after 60 seconds, and the state says so", async () => {
    let ahead = 0;
    const s = await table({ seated: 2, now: () => Date.now() + ahead });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    add(s, 4);
    ahead = 59_000;
    expect(await buyIn(s, s.newcomer("eve"), 4)).toEqual(rejected(KEPT));
    const published = s.sink.publicLog.length;
    ahead = 60_000;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.sink.publicLog.length).toBeGreaterThan(published);
    expect(s.sink.lastState().bots).toEqual({ max: 5, wanted: 3, seats: [] });
    expect(await buyIn(s, s.newcomer("fay"), 4)).toEqual({ ok: true });
    // The loop's sleeps are on the fake timers here, so it is stopped before they are taken away.
    const stopping = s.loop.stop(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await stopping;
  });

  it("is dropped when no more bot is on the way", async () => {
    const s = await table({ seated: 2 });
    add(s, 4);
    s.ledger.seatPlayer(5, (s.spare[0] as TestPlayer).address, 5_000n, null);
    await until(() => sits(s, 5), "the third bot");
    expect(bots(s)?.seats).toEqual([]);
  });

  it("is not kept when a person took the seat during the vote, and one more bot is still wanted", async () => {
    const s = await table({ people: 2, seated: 1 });
    add(s, 4);
    expect(await buyIn(s, s.newcomer("eve"), 4)).toEqual({ ok: true });
    yes(s, 1);
    expect(bots(s)).toEqual({ max: 5, wanted: 3, seats: [] });
  });

  it("is not a free seat to a claim", async () => {
    const s = await table({ seats: 4, max: 4 });
    add(s, 3);
    for (const seat of [1, 2]) s.ledger.seatPlayer(seat, (s.spare[seat] as TestPlayer).address, 5_000n, null);
    await until(() => sits(s, 2), "two bots");
    expect(bots(s)?.seats).toEqual([3]);
    expect(await s.loop.requestClaim(s.newcomer("eve").address, { type: "claimSeat", table: 1, seat: 1 })).toEqual({ ok: true });
  });
});

describe("a bot's buy-in", () => {
  it("is refused beyond the wanted number", async () => {
    const s = await table({ seated: 2 });
    expect(await buyIn(s, s.spare[0] as TestPlayer, 3)).toEqual(rejected(NOT_WANTED));
  });

  it("is refused for the second of two at once", async () => {
    const s = await table({ seated: 1 });
    const release = s.ledger.holdWrites();
    const replies = await Promise.all([buyIn(s, s.spare[0] as TestPlayer, 2), buyIn(s, s.spare[1] as TestPlayer, 3)]);
    expect(replies).toEqual([{ ok: true }, rejected(NOT_WANTED)]);
    release();
  });

  it("is refused while an included buy-in has not been read from the chain yet", async () => {
    const s = await table({ seated: 1 });
    const release = s.ledger.holdWrites();
    expect(await buyIn(s, s.spare[0] as TestPlayer, 2)).toEqual({ ok: true });
    const real = s.ledger.loadTable.bind(s.ledger);
    let answer = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const read = vi.spyOn(s.ledger, "loadTable").mockImplementation(async () => {
      await gate;
      return real();
    });
    release();
    await until(() => s.sink.lastState().pending.length === 0 || read.mock.calls.length > 0, "the inclusion");
    await until(() => s.ledger.core.seats.has(2), "the seat on the chain");
    await new Promise((r) => setTimeout(r, 30));
    expect(sits(s, 2)).toBe(false);
    expect(await buyIn(s, s.spare[1] as TestPlayer, 3)).toEqual(rejected(NOT_WANTED));
    answer();
    await until(() => sits(s, 2), "the bot");
  });

  it("is refused after the read that follows its inclusion failed, until the seat is read", async () => {
    // The loop polls only when poked, so the read that fails is the one after the inclusion.
    const s = await table({ seated: 1, idlePollMs: 60_000 });
    const release = s.ledger.holdWrites();
    expect(await buyIn(s, s.spare[0] as TestPlayer, 2)).toEqual({ ok: true });
    const real = s.ledger.loadTable.bind(s.ledger);
    let answer = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const read = vi
      .spyOn(s.ledger, "loadTable")
      .mockImplementation(async () => {
        await gate;
        return real();
      })
      .mockImplementationOnce(() => Promise.reject(new Error("the node is away")));
    release();
    await until(() => read.mock.calls.length > 0, "the failed read");
    await new Promise((r) => setTimeout(r, 30));
    expect(sits(s, 2)).toBe(false);
    expect(await buyIn(s, s.spare[1] as TestPlayer, 3)).toEqual(rejected(NOT_WANTED));
    answer();
    await until(() => sits(s, 2), "the bot");
    expect(bots(s)?.wanted).toBe(2);
    expect(await buyIn(s, s.spare[1] as TestPlayer, 3)).toEqual(rejected(NOT_WANTED));
  });

  it("is accepted again after one was refused by the chain", async () => {
    const s = await table({ seated: 1 });
    s.ledger.core.failNext.add("buyIn");
    expect(await buyIn(s, s.spare[0] as TestPlayer, 2)).toEqual({ ok: true });
    await until(() => s.loop.state().pending.length === 0, "the refusal");
    expect(await buyIn(s, s.spare[1] as TestPlayer, 3)).toEqual({ ok: true });
  });
});

describe("an add vote the table changed under", () => {
  it("changes nothing when no seat is free by the end", async () => {
    const s = await table({ people: 2, seated: 1, seats: 5 });
    expect(add(s, 3)).toEqual({ ok: true });
    for (const seat of [3, 4]) {
      const p = s.newcomer(`late${seat}`);
      s.ledger.seatPlayer(seat, p.address, 5_000n, p.session.address);
    }
    await until(() => sits(s, 4), "a full table");
    yes(s, 1);
    // Nothing changed, so the page must not say that a bot joins. The starter is not made to wait for it.
    expect(s.loop.state().votes?.addLast?.passed).toBe(false);
    for (const seat of [3, 4]) s.ledger.externalLeave(seat);
    await until(() => !sits(s, 3) && !sits(s, 4), "the late ones to go");
    expect(bots(s)).toEqual({ max: 5, wanted: 2, seats: [] });
    expect(add(s, 3)).toEqual({ ok: true });
  });
});

describe("the stored number and the number in effect", () => {
  /** A further person in a seat, online and so on the roll of the next vote. */
  async function join(s: Table, seat: number): Promise<TestPlayer> {
    const p = s.newcomer(`late${seat}`);
    s.ledger.seatPlayer(seat, p.address, 5_000n, p.session.address);
    await until(() => sits(s, seat), "a further person");
    return p;
  }

  it("after a remove vote is one under the number in effect", async () => {
    const s = await table({ seated: 2 });
    for (let i = 0; i < 3; i++) expect(add(s)).toEqual({ ok: true });
    expect(bots(s)?.wanted).toBe(5);
    const eve = await join(s, 5);
    expect(bots(s)?.wanted).toBe(4);
    expect(remove(s, 1)).toEqual({ ok: true });
    const voteId = s.loop.state().votes?.open?.id as string;
    expect(s.loop.castVote(eve.address, { type: "castVote", table: 1, voteId, yes: true })).toEqual({ ok: true });
    await until(() => !sits(s, 1), "the bot to go");
    s.ledger.externalLeave(5);
    await until(() => !sits(s, 5), "the second person to go");
    expect(bots(s)?.wanted).toBe(3);
  });

  it("after an add vote is one over the number in effect", async () => {
    const s = await table({ people: 2, seated: 1 });
    add(s);
    yes(s, 1);
    expect(bots(s)?.wanted).toBe(3);
    // People can only push the number in effect under the stored one while a vote runs: the vote is refused otherwise.
    expect(add(s)).toEqual({ ok: true });
    for (const seat of [3, 4]) await join(s, seat);
    expect(bots(s)?.wanted).toBe(2);
    expect(yes(s, 1)).toEqual({ ok: true });
    for (const seat of [3, 4]) s.ledger.externalLeave(seat);
    await until(() => !sits(s, 3) && !sits(s, 4), "the late ones to go");
    expect(bots(s)?.wanted).toBe(3);
  });

  it("stays when an add vote is voted down", async () => {
    const s = await table({ people: 2, seated: 1 });
    add(s);
    const voteId = s.loop.state().votes?.addOpen?.id as string;
    expect(s.loop.castVote(s.at(1), { type: "castVote", table: 1, voteId, yes: false })).toEqual({ ok: true });
    expect(s.loop.state().votes?.addLast?.passed).toBe(false);
    expect(bots(s)?.wanted).toBe(2);
  });

  it("stays when an add vote runs out with too few yes votes", async () => {
    const s = await table({ people: 2, seated: 1 });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    add(s);
    await vi.advanceTimersByTimeAsync(VOTE_MS);
    expect(s.loop.state().votes?.addLast?.passed).toBe(false);
    expect(bots(s)?.wanted).toBe(2);
    // The loop's sleeps are on the fake timers here, so it is stopped before they are taken away.
    const stopping = s.loop.stop(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await stopping;
  });
});

describe("the start value comes back", () => {
  it("only once no person and no bot is left", async () => {
    const s = await table({ seated: 2 });
    add(s, 4);
    s.ledger.externalLeave(0);
    await until(() => !sits(s, 0), "the last person to go");
    expect(bots(s)).toEqual({ max: 5, wanted: 3, seats: [] });
    for (const seat of [1, 2]) s.ledger.externalLeave(seat);
    await until(() => !sits(s, 1) && !sits(s, 2), "the bots to go");
    expect(bots(s)?.wanted).toBe(2);
  });

  it("not while a person's buy-in is pending", async () => {
    const s = await table();
    add(s);
    const release = s.ledger.holdWrites();
    expect(await buyIn(s, s.newcomer("eve"), 4)).toEqual({ ok: true });
    s.ledger.externalLeave(0);
    await until(() => !sits(s, 0), "the first person to go");
    expect(bots(s)?.wanted).toBe(3);
    release();
  });

  it("not while a seat is held for a person, and then it does", async () => {
    const s = await table({ seatHoldMs: 300, config: { handFee: 10n } });
    add(s);
    // A stack too short to be dealt in goes to the lobby balance, and the seat is held.
    s.ledger.core.seats.get(0)!.stack = 10n;
    await until(() => (s.loop.state().holds?.length ?? 0) === 1, "the hold");
    expect(bots(s)?.wanted).toBe(3);
    await until(() => (s.loop.state().holds?.length ?? 0) === 0, "the hold to end");
    expect(bots(s)?.wanted).toBe(2);
  });
});
