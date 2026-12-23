// Taking a bot's seat (PLAN 3.12): at a full table a person claims a house bot's seat, the table removes the bot between two
// hands and holds the seat for the claimant's ordinary buy-in.
import type { PublicTableState } from "@telcoinpoker/shared";
import type { Address } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLAIM_COOLDOWN_MS, SeatClaims } from "../../src/table/seatClaims";
import type { ClaimBlocker } from "../../src/table/types";
import { setup, TestPlayer, until, type PlayerSpec, type Scenario, type SetupOptions } from "./harness";

const STACK = 5_000n;
const TAKEN = "A player took this seat.";
const STOPPED = "The table stopped before your seat was free.";
const REJECTED = (message: string) => ({ ok: false, code: "REJECTED", message });

const open: Scenario[] = [];
afterEach(async () => {
  for (const s of open.splice(0)) await s.loop.stop(0);
});

interface Table extends Scenario {
  at: (i: number) => Address;
  /** A player who is not seated, online, with a lobby balance and a session key. */
  newcomer: (name: string) => TestPlayer;
}

/** `specs` seated, those at the indexes `bots` being house bots. The table has as many seats as `specs` unless told otherwise. */
function table(specs: PlayerSpec[], bots: number[], options: SetupOptions = {}): Table {
  const houseBots = new Set<string>();
  const names = new Map<string, string>();
  let players: ReadonlyMap<string, TestPlayer> = new Map();
  // Copies: a test moves a scripted player to another seat.
  const s = setup(specs.map((spec) => ({ ...spec })), {
    ...options,
    config: { maxSeats: specs.length, ...options.config },
    houseBots,
    identity: async (owner) => {
      const username = names.get(owner.toLowerCase()) ?? players.get(owner.toLowerCase())?.name;
      return username === undefined ? null : { username, country: "US" };
    },
  });
  players = s.sink.players;
  open.push(s);
  const at = (i: number): Address => s.players[i]?.address as Address;
  for (const i of bots) houseBots.add(at(i).toLowerCase());
  const newcomer = (name: string): TestPlayer => {
    const p = new TestPlayer({ seat: -1, stack: 0n }, name, { sink: s.sink });
    s.sink.players.set(p.address.toLowerCase(), p);
    s.ledger.core.lobby.set(p.address.toLowerCase(), 1_000n);
    s.ledger.core.keys.set(p.address.toLowerCase(), p.session.address);
    return p;
  };
  return { ...s, at, newcomer };
}

const human = (seat: number, over: Partial<PlayerSpec> = {}): PlayerSpec => ({ seat, stack: STACK, ...over });
const HEADS_UP = [human(0), human(1)];
const THREE = [human(0), human(1), human(2)];

const claim = (s: Table, who: TestPlayer | Address, seat: number, claimId?: string) =>
  s.loop.requestClaim(typeof who === "string" ? who : who.address, { type: "claimSeat", table: 1, seat, ...(claimId === undefined ? {} : { claimId }) });
/** The claim ids the state shows, by seat: the claims' first, then the holds'. */
const ids = (s: Table) => [s.loop.state().claims?.map((c) => [c.seat, c.claimId]), s.loop.state().holds?.map((h) => [h.seat, h.claimId])];
const buyIn = (s: Table, owner: Address, seat: number) =>
  s.loop.requestBuyIn(owner, { type: "buyIn", table: 1, seat, amount: "200", nonce: "7", deadline: Math.floor(Date.now() / 1000) + 3600, signature: `0x${"11".repeat(65)}` });

const sent = (s: Table, kind: string): number => s.ledger.core.sent.filter((k) => k === kind).length;
const states = (s: Table): PublicTableState[] => s.sink.publicLog.flatMap((m) => (m.type === "state" ? [m.state] : []));
const told = (s: Table, owner: Address): string[] =>
  s.sink.privateLog.flatMap((m) => (m.owner.toLowerCase() === owner.toLowerCase() && m.msg.type === "error" ? [m.msg.message] : []));
const seated = (s: Table, seat: number): boolean => s.loop.state().seats.some((x) => x.seat === seat);
const holds = (s: Table) => (s.loop.state().holds ?? []).map(({ seat, username, claim: c }) => ({ seat, username, claim: c }));
const inHand = (s: Table): Promise<void> => until(() => s.loop.state().hand?.turn != null, "a turn");
/**
 * Called while a hand is open: resolves once it has settled and the loop is held at its last read before the next openHand, so a test
 * acts "between two hands" for as long as it likes. The returned function lets the loop go on.
 */
async function gap(s: Table): Promise<() => void> {
  const release = s.ledger.holdKeyReads();
  const reads = vi.spyOn(s.ledger, "activeSessionKey");
  await until(() => reads.mock.calls.length > 0, "the gap");
  reads.mockRestore();
  return release;
}
const pause = (ms = 80): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe("claim refusals", () => {
  /** A hand is open and waits, so a claim that were stored would still be there. */
  async function full(specs: PlayerSpec[] = [human(0, { silentAction: true }), human(1, { silentAction: true }), human(2, { silentAction: true })]): Promise<Table> {
    const s = table(specs, [1]);
    await s.loop.start();
    await inHand(s);
    return s;
  }
  const refused = async (s: Table, who: TestPlayer | Address, seat: number, message: string, claims: unknown[] = []): Promise<void> => {
    expect(await claim(s, who, seat)).toEqual(REJECTED(message));
    expect(s.loop.state().claims).toEqual(claims);
    expect(sent(s, "removeSeat")).toBe(0);
  };

  it("sends the state's claim list also when it is empty", async () => {
    const s = await full();
    expect(s.loop.state().claims).toEqual([]);
  });

  it("refuses a bot, a seated player, a stranger without a name and a seat that is none", async () => {
    const s = await full();
    await refused(s, s.at(1), 1, "A house bot cannot take a seat from a bot.");
    await refused(s, s.at(0), 1, "You already have a seat or a request at this table.");
    const nobody: Address = `0x${"5".repeat(40)}`;
    expect(await claim(s, nobody, 1)).toEqual({ ok: false, code: "NO_PROFILE", message: "Claim a username before you sit down." });
    await refused(s, s.newcomer("dave"), 7, "No such seat.");
  });

  it("never claims a person's seat", async () => {
    const s = await full();
    await refused(s, s.newcomer("dave"), 0, "There is no bot in that seat.");
    await refused(s, s.newcomer("erin"), 2, "There is no bot in that seat.");
  });

  it("refuses while a seat frees up after this hand", async () => {
    const s = await full();
    const deadline = Math.floor(Date.now() / 1000) + 3600;
    expect(await s.loop.requestLeave(s.at(2), { type: "leave", table: 1, nonce: "3", deadline, signature: `0x${"11".repeat(65)}` })).toEqual({ ok: true });
    await refused(s, s.newcomer("dave"), 1, "A seat frees up after this hand.");
  });

  it("counts an empty seat as free, and a pending buy-in as taken", async () => {
    const s = table([human(0, { silentAction: true }), human(1, { silentAction: true })], [1], { config: { maxSeats: 3 } });
    await s.loop.start();
    await inHand(s);
    const dave = s.newcomer("dave");
    await refused(s, dave, 1, "A seat is free at this table. Sit there.");
    const release = s.ledger.holdWrites();
    const erin = s.newcomer("erin");
    expect(await buyIn(s, erin.address, 2)).toEqual({ ok: true });
    await refused(s, erin, 1, "You already have a seat or a request at this table.");
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    release();
  });

  it("refuses a second claim on the same bot and a second claim of the same player", async () => {
    const s = table([human(0, { silentAction: true }), human(1, { silentAction: true }), human(2, { silentAction: true })], [1, 2]);
    await s.loop.start();
    await inHand(s);
    const [dave, erin] = [s.newcomer("dave"), s.newcomer("erin")];
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    await refused(s, erin, 1, "Someone else already asked for that seat.", [{ seat: 1, username: "dave" }]);
    await refused(s, dave, 2, "You already asked for a seat at this table.", [{ seat: 1, username: "dave" }]);
  });

  it("refuses on what the chain says about the player", async () => {
    const s = await full();
    const dave = s.newcomer("dave");
    const cases: [ClaimBlocker, string][] = [
      ["balance", "Add chips to your lobby balance first."],
      ["sessionKey", "Renew your session key first."],
      ["flagged", "Your wallet is flagged, so it cannot add money to a table."],
      ["paused", "Money coming in is paused right now."],
      ["staff", "This wallet cannot sit at a table."],
    ];
    const read = vi.spyOn(s.ledger, "claimBlocker");
    for (const [why, sentence] of cases) {
      read.mockResolvedValueOnce(why);
      await refused(s, dave, 1, sentence);
    }
    read.mockRejectedValueOnce(new Error("fetch failed"));
    await refused(s, dave, 1, "Your claim could not be checked. Try again.");
    read.mockRestore();
    s.ledger.core.lobby.set(dave.address.toLowerCase(), s.ledger.core.config.minBuyIn - 1n);
    await refused(s, dave, 1, "Add chips to your lobby balance first.");
  });

  it("reuses the replies of a stopped and of a halted table", async () => {
    const stopped = table(HEADS_UP, [1]);
    await stopped.loop.start();
    await stopped.loop.stop(0);
    await refused(stopped, stopped.newcomer("dave"), 1, "This table is stopping.");

    const halted = table(HEADS_UP, [1]);
    halted.ledger.core.failNext.add("act");
    await halted.loop.start();
    await until(() => halted.loop.status === "halted", "the halt");
    expect(await claim(halted, halted.newcomer("dave"), 1)).toEqual({ ok: false, code: "HALTED", message: "This table is halted." });
    expect(halted.loop.state().claims).toEqual([]);
  });
});

describe("a claim carried out", () => {
  it("waits for the hand, removes the bot after the settle and holds the seat for the claimant's buy-in", async () => {
    const s = table(HEADS_UP, [1]);
    const dave = s.newcomer("dave");
    await s.loop.start();
    await inHand(s);
    const release = s.ledger.holdWrites();
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    expect(s.loop.state().claims).toEqual([{ seat: 1, username: "dave" }]);
    await pause();
    expect(sent(s, "removeSeat")).toBe(0);
    release();
    await until(() => !seated(s, 1), "the bot to go");

    const result = s.sink.results()[0];
    const bot = result?.seats.find((x) => x.seat === 1);
    expect(s.ledger.core.lobby.get(s.at(1).toLowerCase())).toBe(STACK - BigInt(bot?.committed ?? "0") + BigInt(bot?.payout ?? "0"));
    expect(s.ledger.core.sent.indexOf("removeSeat")).toBeGreaterThan(s.ledger.core.sent.indexOf("settle"));
    expect(told(s, s.at(1))).toContain(TAKEN);
    expect(holds(s)).toEqual([{ seat: 1, username: "dave", claim: true }]);
    expect(s.loop.state().claims).toEqual([]);
    // No state ever showed the seat free without its hold.
    for (const state of states(s)) {
      if (!state.seats.some((x) => x.seat === 1)) expect(state.holds?.map((h) => h.seat)).toEqual([1]);
    }

    expect(await buyIn(s, s.newcomer("erin").address, 1)).toEqual(REJECTED("That seat is held for its player for a minute."));
    // The scripted turns of seat 1 pass from the bot to dave.
    if (s.players[1]) s.players[1].spec.seat = -1;
    dave.spec.seat = 1;
    expect(await buyIn(s, dave.address, 1)).toEqual({ ok: true });
    await until(() => s.loop.state().handsPlayed >= 2, "a hand with the claimant");
    expect(s.sink.results()[1]?.seats.map((x) => x.username)).toEqual(["alice", "dave"]);
    expect(holds(s)).toEqual([]);
    expect(s.ledger.core.halted).toBeNull();
  });

  it("applies a claim made between two hands before the next hand opens", async () => {
    const s = table(THREE, [2]);
    await s.loop.start();
    await inHand(s);
    const release = await gap(s);
    expect(await claim(s, s.newcomer("dave"), 2)).toEqual({ ok: true });
    release();
    await until(() => sent(s, "openHand") === 2, "the next hand");
    const kinds = s.ledger.core.sent;
    expect(sent(s, "removeSeat")).toBe(1);
    expect(kinds.indexOf("removeSeat")).toBeLessThan(kinds.lastIndexOf("openHand"));
  });

  it("applies claims for two bots one after the other", async () => {
    const s = table(THREE, [1, 2]);
    const [dave, erin] = [s.newcomer("dave"), s.newcomer("erin")];
    let running = 0;
    let most = 0;
    const real = s.ledger.removeSeat.bind(s.ledger);
    vi.spyOn(s.ledger, "removeSeat").mockImplementation(async (id, seat) => {
      most = Math.max(most, ++running);
      try {
        return await real(id, seat);
      } finally {
        running--;
      }
    });
    await s.loop.start();
    await inHand(s);
    const release = s.ledger.holdWrites();
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    expect(await claim(s, erin, 2)).toEqual({ ok: true });
    release();
    await until(() => s.loop.state().seats.length === 1, "both bots to go");
    expect(holds(s)).toEqual([
      { seat: 1, username: "dave", claim: true },
      { seat: 2, username: "erin", claim: true },
    ]);
    expect([most, sent(s, "removeSeat"), s.loop.state().claims]).toEqual([1, 2, []]);
  });

  it("removes a bot once when it is also voted out, and the claimant gets the hold", async () => {
    const s = table(HEADS_UP, [1]);
    const dave = s.newcomer("dave");
    await s.loop.start();
    await inHand(s);
    const release = s.ledger.holdWrites();
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    expect(s.loop.startVote(s.at(0), { type: "startVote", table: 1, motion: { kind: "removeBot", seat: 1 } })).toEqual({ ok: true });
    release();
    await until(() => holds(s).length === 1, "the hold");
    expect(holds(s)).toEqual([{ seat: 1, username: "dave", claim: true }]);
    expect([sent(s, "removeSeat"), s.loop.state().claims]).toEqual([1, []]);
  });

  it("goes straight to the hold when the bot has already gone", async () => {
    const s = table(THREE, [2]);
    await s.loop.start();
    await inHand(s);
    const release = await gap(s);
    expect(await claim(s, s.newcomer("dave"), 2)).toEqual({ ok: true });
    s.ledger.externalLeave(2);
    release();
    await until(() => holds(s).length === 1, "the hold");
    expect(holds(s)).toEqual([{ seat: 2, username: "dave", claim: true }]);
    expect(sent(s, "removeSeat")).toBe(0);
  });

  it("drops the claim when a person has the seat by then", async () => {
    const s = table(THREE, [2]);
    await s.loop.start();
    await inHand(s);
    const release = await gap(s);
    const dave = s.newcomer("dave");
    expect(await claim(s, dave, 2)).toEqual({ ok: true });
    const erin = s.newcomer("erin");
    // The bot's scripted turns end with its seat: the next player there is silent.
    if (s.players[2]) s.players[2].spec.seat = -1;
    s.ledger.externalLeave(2);
    s.ledger.seatPlayer(2, erin.address, STACK, erin.session.address);
    release();
    await until(() => told(s, dave.address).length === 1, "the message");
    expect(told(s, dave.address)).toEqual(["That seat was taken."]);
    expect([sent(s, "removeSeat"), s.loop.state().claims, holds(s)]).toEqual([0, [], []]);
  });

  it("lets the hold of a claim run out, and then anyone may sit", async () => {
    const s = table(HEADS_UP, [1], { seatHoldMs: 150 });
    if (s.players[0]) s.players[0].online = false; // no hand opens
    await s.loop.start();
    expect(await claim(s, s.newcomer("dave"), 1)).toEqual({ ok: true });
    await until(() => states(s).some((st) => st.holds?.some((h) => h.claim === true)), "the hold");
    await until(() => holds(s).length === 0, "the hold to end");
    expect(seated(s, 1)).toBe(false);
    expect(await buyIn(s, s.newcomer("erin").address, 1)).toEqual({ ok: true });
  });
});

describe("the claim id of the page", () => {
  it("is shown with the claim and then on its hold, when the bot is removed for it", async () => {
    const s = table(HEADS_UP, [1]);
    const dave = s.newcomer("dave");
    await s.loop.start();
    await inHand(s);
    const release = s.ledger.holdWrites();
    expect(await claim(s, dave, 1, "id-of-dave")).toEqual({ ok: true });
    expect(ids(s)).toEqual([[[1, "id-of-dave"]], []]);
    release();
    await until(() => holds(s).length === 1, "the hold");
    expect(sent(s, "removeSeat")).toBe(1);
    expect(ids(s)).toEqual([[], [[1, "id-of-dave"]]]);
  });

  it("is on the hold of another seat that came free", async () => {
    const s = table([human(0), human(1), human(2), human(3)], [1]);
    const erin = s.newcomer("erin");
    await s.loop.start();
    await inHand(s);
    const release = s.ledger.holdWrites();
    expect(await claim(s, erin, 1, "id-of-erin")).toEqual({ ok: true });
    s.ledger.externalLeave(3);
    release();
    await until(() => holds(s).length === 1, "the hold");
    expect(sent(s, "removeSeat")).toBe(0);
    expect(ids(s)).toEqual([[], [[3, "id-of-erin"]]]);
  });

  it("is left out, not sent empty, when the claim came without one", async () => {
    const s = table(HEADS_UP, [1]);
    const dave = s.newcomer("dave");
    await s.loop.start();
    await inHand(s);
    const release = s.ledger.holdWrites();
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    expect(Object.keys(s.loop.state().claims?.[0] ?? {})).toEqual(["seat", "username"]);
    release();
    await until(() => holds(s).length === 1, "the hold");
    expect(Object.keys(s.loop.state().holds?.[0] ?? {})).not.toContain("claimId");
  });
});

describe("a claim that does not go through", () => {
  /** A heads-up hand held open with dave's claim on the bot; `release` lets the hand finish. */
  async function claimed(options: SetupOptions = {}): Promise<{ s: Table; dave: TestPlayer; release: () => void }> {
    const s = table(HEADS_UP, [1], options);
    const dave = s.newcomer("dave");
    await s.loop.start();
    await inHand(s);
    const release = s.ledger.holdWrites();
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    return { s, dave, release };
  }
  const nothingDone = (s: Table): void => {
    expect([sent(s, "removeSeat"), s.loop.state().claims, holds(s)]).toEqual([0, [], []]);
    expect(seated(s, 1)).toBe(true);
  };

  it("is cancelled by releaseSeat before the hand ends", async () => {
    const { s, dave, release } = await claimed();
    s.loop.releaseSeat(s.newcomer("erin").address);
    expect(s.loop.state().claims).toHaveLength(1);
    expect(s.loop.releaseSeat(dave.address)).toEqual({ ok: true });
    expect(s.loop.state().claims).toEqual([]);
    release();
    await until(() => s.loop.state().handsPlayed >= 2, "more hands");
    nothingDone(s);
  });

  it("is cancelled while still being checked", async () => {
    const s = table([human(0, { silentAction: true }), human(1, { silentAction: true })], [1]);
    const dave = s.newcomer("dave");
    await s.loop.start();
    await inHand(s);
    const pending = claim(s, dave, 1);
    s.loop.releaseSeat(dave.address);
    await pending;
    expect(s.loop.state().claims).toEqual([]);
  });

  it("adds no hold when it is cancelled while removeSeat is on its way", async () => {
    const s = table(HEADS_UP, [1]);
    if (s.players[0]) s.players[0].online = false;
    const dave = s.newcomer("dave");
    await s.loop.start();
    const remove = vi.spyOn(s.ledger, "removeSeat");
    const release = s.ledger.holdWrites();
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    await until(() => remove.mock.calls.length === 1, "removeSeat");
    s.loop.releaseSeat(dave.address);
    release();
    await until(() => !seated(s, 1), "the bot to go");
    await pause();
    expect([holds(s), s.loop.state().claims]).toEqual([[], []]);
  });

  it("is dropped when the claimant is offline by then", async () => {
    const { s, dave, release } = await claimed();
    dave.online = false;
    release();
    await until(() => s.loop.state().handsPlayed >= 2, "more hands");
    nothingDone(s);
  });

  it("is dropped when the check fails by then", async () => {
    const { s, dave, release } = await claimed();
    s.ledger.core.lobby.set(dave.address.toLowerCase(), 0n);
    release();
    await until(() => s.loop.state().handsPlayed >= 2, "more hands");
    nothingDone(s);
    expect(told(s, dave.address)).toEqual(["Add chips to your lobby balance first."]);
    expect(s.ledger.core.halted).toBeNull();
  });

  it("is cleared by a stop, and the claimant is told", async () => {
    const { s, dave, release } = await claimed();
    const stopping = s.loop.stop(0);
    expect(s.loop.state().claims).toEqual([]);
    release();
    await stopping;
    expect(told(s, dave.address)).toEqual([STOPPED]);
    nothingDone(s);
  });

  it("is cleared by a halt, and the claimant is told", async () => {
    const { s, dave, release } = await claimed();
    s.ledger.core.failNext.add("act");
    release();
    await until(() => s.loop.status === "halted", "the halt");
    expect(told(s, dave.address)).toEqual([STOPPED]);
    nothingDone(s);
  });

  it("adds no hold when the table stops while removeSeat is on its way", async () => {
    const s = table(HEADS_UP, [1]);
    if (s.players[0]) s.players[0].online = false;
    const dave = s.newcomer("dave");
    await s.loop.start();
    const remove = vi.spyOn(s.ledger, "removeSeat");
    const release = s.ledger.holdWrites();
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    await until(() => remove.mock.calls.length === 1, "removeSeat");
    const stopping = s.loop.stop(0);
    release();
    await stopping;
    expect(told(s, dave.address)).toEqual([STOPPED]);
    expect([holds(s), s.loop.state().claims]).toEqual([[], []]);
    expect(states(s).filter((st) => (st.holds?.length ?? 0) > 0)).toEqual([]);
  });

  it("does not come again for five minutes after a bot was removed for that player", async () => {
    let ahead = 0;
    const s = table(HEADS_UP, [1], { now: () => Date.now() + ahead });
    if (s.players[0]) s.players[0].online = false;
    const dave = s.newcomer("dave");
    await s.loop.start();
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    await until(() => holds(s).length === 1, "the hold");
    s.loop.releaseSeat(dave.address);
    s.ledger.seatPlayer(1, s.at(1), STACK, s.players[1]?.session.address ?? null);
    await until(() => seated(s, 1), "the bot back");

    ahead = CLAIM_COOLDOWN_MS - 10_000;
    expect(await claim(s, dave, 1)).toEqual(REJECTED("You took a bot's seat here a moment ago. Try again in a few minutes."));
    expect([sent(s, "removeSeat"), s.loop.state().claims]).toEqual([1, []]);
    ahead = CLAIM_COOLDOWN_MS + 1_000;
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
  });
});

describe("a claim and the rest of the table", () => {
  it("keeps a freed claimed seat from everyone else before the hold exists", async () => {
    const s = table(HEADS_UP, [1]);
    const [dave, erin] = [s.newcomer("dave"), s.newcomer("erin")];
    await s.loop.start();
    await inHand(s);
    const release = s.ledger.holdWrites();
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    s.loop.startVote(s.at(0), { type: "startVote", table: 1, motion: { kind: "removeBot", seat: 1 } });
    // Queued while the vote's removal holds the request queue, so it runs before the claim step.
    let stranger: ReturnType<typeof buyIn> | null = null;
    const real = s.ledger.removeSeat.bind(s.ledger);
    vi.spyOn(s.ledger, "removeSeat").mockImplementationOnce((id, seat) => {
      stranger = buyIn(s, erin.address, 1);
      return real(id, seat);
    });
    release();
    await until(() => stranger !== null, "the stranger's buy-in");
    expect(await (stranger as unknown as ReturnType<typeof buyIn>)).toEqual(REJECTED("Someone asked for that seat."));
    await until(() => holds(s).length === 1, "the hold");
    expect(holds(s)).toEqual([{ seat: 1, username: "dave", claim: true }]);
  });

  it("lets the claimant buy into the claimed seat that freed itself", async () => {
    const s = table(HEADS_UP, [1]);
    const dave = s.newcomer("dave");
    await s.loop.start();
    await inHand(s);
    const release = s.ledger.holdWrites();
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    s.loop.startVote(s.at(0), { type: "startVote", table: 1, motion: { kind: "removeBot", seat: 1 } });
    let own: ReturnType<typeof buyIn> | null = null;
    const real = s.ledger.removeSeat.bind(s.ledger);
    vi.spyOn(s.ledger, "removeSeat").mockImplementationOnce((id, seat) => {
      // The bot's scripted turns end with its seat, now that the hand is over.
      if (s.players[1]) s.players[1].spec.seat = -1;
      own = buyIn(s, dave.address, 1);
      return real(id, seat);
    });
    release();
    await until(() => seated(s, 1) && s.loop.state().claims?.length === 0, "dave seated");
    expect(await (own as unknown as ReturnType<typeof buyIn>)).toEqual({ ok: true });
    expect(told(s, dave.address)).toEqual([]);
  });

  it("refuses a claim from a player a seat is held for", async () => {
    const s = table([human(0, { stack: 10n }), human(1), human(2)], [1], { config: { handFee: 10n } });
    await s.loop.start();
    await until(() => holds(s).length === 1 && s.loop.state().hand?.turn != null, "the hold and a hand");
    s.ledger.core.lobby.set(s.at(0).toLowerCase(), 1_000n);
    expect(await claim(s, s.at(0), 1)).toEqual(REJECTED("A seat is held for you. Sit there."));
    expect([s.loop.state().claims, holds(s).map((h) => h.seat), sent(s, "removeSeat")]).toEqual([[], [0], 1]);
  });

  it("refuses a claim from a wallet whose requests the chain refused too often", async () => {
    const s = table(HEADS_UP, [1], { config: { maxSeats: 3 } });
    if (s.players[0]) s.players[0].online = false; // no hand opens
    const dave = s.newcomer("dave");
    await s.loop.start();
    for (let i = 0; i < 2; i++) {
      s.ledger.core.failNext.add("buyIn");
      expect(await buyIn(s, dave.address, 2)).toEqual({ ok: true });
      await until(() => s.loop.state().pending.length === 0 && told(s, dave.address).length === i + 1, "the refusal");
    }
    const erin = s.newcomer("erin");
    s.ledger.seatPlayer(2, erin.address, STACK, erin.session.address);
    await until(() => seated(s, 2), "a full table");
    expect(await claim(s, dave, 1)).toEqual({ ok: false, code: "RATE_LIMITED", message: "Too many of your requests were refused by the chain. Try again later." });
    expect([s.loop.state().claims, sent(s, "removeSeat")]).toEqual([[], 0]);
  });

  it("gives the claimant a seat that came free and leaves the bot seated", async () => {
    const s = table([human(0), human(1), human(2), human(3)], [1]);
    const erin = s.newcomer("erin");
    await s.loop.start();
    await inHand(s);
    const release = s.ledger.holdWrites();
    expect(await claim(s, erin, 1)).toEqual({ ok: true });
    s.ledger.externalLeave(3);
    release();
    await until(() => holds(s).length === 1, "the hold");
    expect(holds(s)).toEqual([{ seat: 3, username: "erin", claim: true }]);
    expect([sent(s, "removeSeat"), seated(s, 1), s.loop.state().claims]).toEqual([0, true, []]);
    // No bot was removed, so the five minutes do not run.
    s.loop.releaseSeat(erin.address);
    s.ledger.seatPlayer(3, s.at(3), STACK, s.players[3]?.session.address ?? null);
    await until(() => seated(s, 3), "a full table");
    expect(await claim(s, erin, 1)).toEqual({ ok: true });
  });

  it("halts, as for a vote, when the chain refuses the removal of a bot that still sits", async () => {
    const s = table(HEADS_UP, [1]);
    if (s.players[0]) s.players[0].online = false;
    const dave = s.newcomer("dave");
    await s.loop.start();
    s.ledger.core.failNext.add("removeSeat");
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    await until(() => s.loop.status === "halted", "the halt");
    expect(told(s, dave.address)).toEqual([STOPPED]);
    expect([s.loop.state().claims, holds(s), seated(s, 1)]).toEqual([[], [], true]);
  });

  it("drops the claim without halting when the chain cannot be read at the gap", async () => {
    const s = table(HEADS_UP, [1]);
    const dave = s.newcomer("dave");
    await s.loop.start();
    await inHand(s);
    const release = s.ledger.holdWrites();
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    vi.spyOn(s.ledger, "claimBlocker").mockRejectedValueOnce(new Error("fetch failed"));
    release();
    await until(() => s.loop.state().handsPlayed >= 2, "more hands");
    expect(told(s, dave.address)).toEqual(["Your claim could not be checked. Try again."]);
    expect([s.ledger.core.halted, s.loop.state().claims, sent(s, "removeSeat")]).toEqual([null, [], 0]);
  });

  it("holds the seat of a claimed bot that busts in the hand", async () => {
    const s = table(HEADS_UP, [1]);
    const dave = s.newcomer("dave");
    await s.loop.start();
    await inHand(s);
    // Who wins a hand is not scripted: the bust is the contract freeing the bot's seat at the settle.
    const real = s.ledger.settle.bind(s.ledger);
    vi.spyOn(s.ledger, "settle").mockImplementationOnce(async (handId, seed) => {
      const done = await real(handId, seed);
      s.ledger.core.seats.delete(1);
      return done;
    });
    const release = s.ledger.holdWrites();
    expect(await claim(s, dave, 1)).toEqual({ ok: true });
    release();
    await until(() => holds(s).length === 1, "the hold");
    expect(holds(s)).toEqual([{ seat: 1, username: "dave", claim: true }]);
    expect(sent(s, "removeSeat")).toBe(0);
  });

  it("stores nothing when the table stops while the claim is checked", async () => {
    const s = table(HEADS_UP, [1]);
    const dave = s.newcomer("dave");
    await s.loop.start();
    await inHand(s);
    let answer = (): void => undefined;
    const read = vi.spyOn(s.ledger, "claimBlocker").mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(null);
        }),
    );
    const pending = claim(s, dave, 1);
    await until(() => read.mock.calls.length === 1, "the check");
    const stopping = s.loop.stop(0);
    answer();
    expect(await pending).toEqual(REJECTED("This table is stopping."));
    await stopping;
    expect([s.loop.state().claims, told(s, dave.address), sent(s, "removeSeat")]).toEqual([[], [], 0]);
  });

  it("drops the claim of a player who sits by then: in another seat with a word, in the claimed one without", async () => {
    const s = table(THREE, [2]);
    const [dave, erin] = [s.newcomer("dave"), s.newcomer("erin")];
    await s.loop.start();
    await inHand(s);
    let release = await gap(s);
    expect(await claim(s, dave, 2)).toEqual({ ok: true });
    // Seat 0's scripted turns pass to dave.
    if (s.players[0]) s.players[0].spec.seat = -1;
    dave.spec.seat = 0;
    s.ledger.externalLeave(0);
    s.ledger.seatPlayer(0, dave.address, STACK, dave.session.address);
    release();
    await until(() => s.loop.state().claims?.length === 0, "the claim to end");
    expect(told(s, dave.address)).toEqual(["You already have a seat or a request at this table."]);

    await inHand(s);
    release = await gap(s);
    expect(await claim(s, erin, 2)).toEqual({ ok: true });
    if (s.players[2]) s.players[2].spec.seat = -1;
    s.ledger.externalLeave(2);
    s.ledger.seatPlayer(2, erin.address, STACK, erin.session.address);
    release();
    await until(() => s.loop.state().claims?.length === 0, "the claim to end");
    expect([told(s, erin.address), holds(s), sent(s, "removeSeat")]).toEqual([[], [], 0]);
  });
});

describe("SeatClaims", () => {
  const A: Address = `0x${"a".repeat(40)}`;
  const UPPER: Address = `0x${"A".repeat(40)}`;

  it("keeps one claim per player, tells a cancelled one from a new one and remembers removals for a while", () => {
    let now = 0;
    const claims = new SeatClaims({ now: () => now });
    const first = claims.add(3, A, "a", claims.epoch(A));
    expect(first).not.toBeNull();
    expect(claims.view()).toEqual([{ seat: 3, username: "a" }]);
    expect(claims.of(UPPER)).toBe(first);
    expect(claims.onSeat(3)).toBe(first);
    const before = claims.epoch(A);
    expect(claims.cancel(UPPER)).toBe(true);
    expect(claims.cancel(A)).toBe(false);
    // Asked before the cancel: not stored.
    expect(claims.add(3, A, "a", before)).toBeNull();
    const second = claims.add(3, A, "a", claims.epoch(A));
    expect(claims.has(first as never)).toBe(false);
    expect(claims.clear()).toEqual([second]);
    expect(claims.view()).toEqual([]);

    claims.noteRemoval(A);
    now = CLAIM_COOLDOWN_MS - 1;
    expect(claims.removedLately(UPPER)).toBe(true);
    now = CLAIM_COOLDOWN_MS;
    expect(claims.removedLately(A)).toBe(false);
  });
});
