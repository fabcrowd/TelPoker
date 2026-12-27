// Votes at the table: people vote, bots never do; a passed vote is carried out between hands.
import type { Address } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TableHub, type Connection } from "../../src/table/hub";
import { TableVotes, VOTE_COOLDOWN_MS, VOTE_MS, votesNeeded, type MotionFacts, type Voter } from "../../src/table/votes";
import { setup, until, type PlayerSpec, type Scenario, type SetupOptions } from "./harness";

const voter = (n: number): Voter => ({ owner: `0x${String(n).repeat(40)}` as Address, username: `p${n}` });
const [A, B, C, BOT] = [voter(1), voter(2), voter(3), voter(9)];
const RAISE: MotionFacts = { motion: { kind: "raiseBlinds" }, bot: null };
const REMOVE: MotionFacts = { motion: { kind: "removeBot", seat: 4 }, bot: BOT };

function tally() {
  const clock = { now: 1_000 };
  const passed: MotionFacts[] = [];
  const votes = new TableVotes({ now: () => clock.now, changed: () => undefined, passed: (f) => void passed.push(f) });
  const id = (): string => votes.view().open?.id ?? "none";
  return { clock, passed, votes, id };
}

describe("the count", () => {
  afterEach(() => void vi.useRealTimers());

  it("needs more than half", () => {
    expect([1, 2, 3, 4, 5].map(votesNeeded)).toEqual([1, 2, 2, 3, 3]);
  });

  it("passes at once for a person alone at the table", () => {
    const t = tally();
    expect(t.votes.start(A, REMOVE, [A])).toEqual({ ok: true });
    expect(t.passed).toEqual([REMOVE]);
    expect(t.votes.view()).toMatchObject({ open: null, last: { passed: true, bot: "p9" } });
  });

  it("waits for the second yes of two", () => {
    const t = tally();
    t.votes.start(A, RAISE, [A, B]);
    expect(t.votes.view().open).toMatchObject({ voters: ["p1", "p2"], yes: ["p1"], no: [], needed: 2, startedBy: "p1" });
    expect(t.passed).toEqual([]);
    expect(t.votes.cast(B.owner, t.id(), true)).toEqual({ ok: true });
    expect(t.passed).toEqual([RAISE]);
  });

  it("ends as soon as it cannot pass, and makes the starter wait", () => {
    const t = tally();
    t.votes.start(A, RAISE, [A, B]);
    t.votes.cast(B.owner, t.id(), false);
    expect(t.votes.view()).toMatchObject({ open: null, last: { passed: false } });
    expect(t.votes.start(A, RAISE, [A, B])).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(t.votes.start(B, RAISE, [A, B])).toEqual({ ok: true });
    t.votes.cancel();
    t.clock.now += VOTE_COOLDOWN_MS;
    expect(t.votes.start(A, RAISE, [A, B])).toEqual({ ok: true });
    t.votes.cancel();
    expect(t.passed).toEqual([]);
  });

  it("counts one ballot each, only from the roll, only in the open vote", () => {
    const t = tally();
    t.votes.start(A, RAISE, [A, B, C]);
    const id = t.id();
    expect(t.votes.cast(A.owner, id, true)).toMatchObject({ ok: false, code: "REJECTED" });
    expect(t.votes.cast(BOT.owner, id, true)).toMatchObject({ ok: false, code: "REJECTED" });
    expect(t.votes.cast(B.owner, "other", true)).toMatchObject({ ok: false, code: "STALE" });
    expect(t.votes.start(B, REMOVE, [A, B, C])).toMatchObject({ ok: false, code: "REJECTED" });
    expect(t.votes.view().open?.yes).toEqual(["p1"]);
    t.votes.cancel();
  });

  it("runs out", () => {
    vi.useFakeTimers();
    const t = tally();
    t.votes.start(A, RAISE, [A, B]);
    vi.advanceTimersByTime(VOTE_MS);
    expect(t.votes.view()).toMatchObject({ open: null, last: { passed: false } });
    expect(t.passed).toEqual([]);
  });

  it("drops the ballot of a voter who left, and a vote about a bot that has gone", () => {
    const t = tally();
    t.votes.start(A, RAISE, [A, B, C]);
    t.votes.retain(new Set([B.owner, C.owner]));
    expect(t.votes.view().open).toMatchObject({ voters: ["p2", "p3"], yes: [], needed: 2 });
    t.votes.cancel();
    t.votes.start(B, REMOVE, [B, C]);
    t.votes.retain(new Set([B.owner, C.owner]));
    expect(t.votes.view().open).toBeNull();
    expect(t.passed).toEqual([]);
  });
});

/** Players of `specs`, those at `bots` being house bots. */
function table(specs: PlayerSpec[], bots: number[], options: SetupOptions = {}): Scenario & { at: (i: number) => Address } {
  const houseBots = new Set<string>();
  const s = setup(specs, { ...options, houseBots });
  const at = (i: number): Address => s.players[i]?.address as Address;
  for (const i of bots) houseBots.add(at(i).toLowerCase());
  return { ...s, at };
}
const raise = { type: "startVote", table: 1, motion: { kind: "raiseBlinds" } } as const;
const removeBot = (seat: number) => ({ type: "startVote", table: 1, motion: { kind: "removeBot", seat } }) as const;
const RICH = { maxBuyIn: 100_000n };

describe("votes at the table", () => {
  it("removes a voted-out bot between hands, keeps it out, and lets the others play on", async () => {
    const s = table([{ seat: 0, stack: 5_000n }, { seat: 1, stack: 5_000n }, { seat: 2, stack: 5_000n }], [2]);
    await s.loop.start();
    await until(() => s.loop.state().hand !== null, "a hand");
    expect(s.loop.startVote(s.at(0), removeBot(2))).toEqual({ ok: true });
    const vote = s.loop.state().votes?.open;
    expect(vote).toMatchObject({ bot: "carol", voters: ["alice", "bob"], needed: 2 });
    expect(s.loop.castVote(s.at(2), { type: "castVote", table: 1, voteId: vote?.id as string, yes: false })).toMatchObject({ ok: false });
    expect(s.loop.castVote(s.at(1), { type: "castVote", table: 1, voteId: vote?.id as string, yes: true })).toEqual({ ok: true });
    await until(() => !s.loop.state().seats.some((x) => x.seat === 2), "the bot to go");
    // Never marked as leaving in the middle of a hand.
    expect(s.sink.publicLog.some((m) => m.type === "state" && m.state.seats.some((x) => x.seat === 2 && x.leaving))).toBe(false);
    expect(s.loop.state()).toMatchObject({ houseBots: 0, votes: { botsOut: [], last: { passed: true } } });
    const deadline = Math.floor(Date.now() / 1000) + 3600;
    const back = { type: "buyIn", table: 1, seat: 2, amount: "200", nonce: "7", deadline, signature: `0x${"11".repeat(65)}` } as const;
    expect(await s.loop.requestBuyIn(s.at(2), back)).toMatchObject({ ok: false, code: "REJECTED" });
    const played = s.loop.state().handsPlayed;
    await until(() => s.loop.state().handsPlayed > played + 1, "more hands");
    await s.loop.stop();
    expect(s.ledger.core.halted).toBeNull();
    expect(s.ledger.totalChips()).toBe(15_000n);
  });

  it("raises the blinds between hands and plays the next hand with them", async () => {
    const s = table([{ seat: 0, stack: 50_000n }, { seat: 1, stack: 50_000n }], [1], { config: RICH });
    await s.loop.start();
    const before = BigInt(s.loop.state().rules.bigBlind);
    await until(() => s.loop.state().hand !== null, "a hand");
    expect(s.loop.startVote(s.at(0), raise)).toEqual({ ok: true });
    await until(() => BigInt(s.loop.state().rules.bigBlind) === before * 2n, "the raise");
    const played = s.loop.state().handsPlayed;
    const posted = (): boolean => s.loop.state().hand?.actions?.some((a) => a.kind === "bigBlind" && BigInt(a.amount) === before * 2n) ?? false;
    await until(posted, "the new big blind");
    await until(() => s.loop.state().handsPlayed > played + 1, "two more hands");
    await s.loop.stop();
    expect(s.ledger.core.halted).toBeNull();
    expect(s.ledger.core.sent.filter((k) => k === "setBlindLevel")).toHaveLength(1);
  });

  it("keeps the new blinds when a lagging node still answers the old ones", async () => {
    const s = table([{ seat: 0, stack: 5_000n, silentAction: true }], [], { config: RICH });
    await s.loop.start();
    const old = await s.ledger.loadTable();
    expect(s.loop.startVote(s.at(0), raise)).toEqual({ ok: true });
    await until(() => s.ledger.core.blindLevel === 1, "the raise");
    s.ledger.loadTable = () => Promise.resolve(old);
    await new Promise((r) => setTimeout(r, 60));
    expect(BigInt(s.loop.state().rules.bigBlind)).toBe(old.config.bigBlind * 2n);
    await s.loop.stop();
  });

  it("starts afresh once the last person has gone: blinds back, bots welcome", async () => {
    const s = table([{ seat: 0, stack: 5_000n, silentAction: true }, { seat: 1, stack: 5_000n, silentAction: true }], [1], { config: RICH });
    if (s.players[1]) s.players[1].online = false; // no hand opens
    await s.loop.start();
    const before = s.loop.state().rules.bigBlind;
    s.loop.startVote(s.at(0), raise);
    await until(() => s.ledger.core.blindLevel === 1, "the raise");
    s.loop.startVote(s.at(0), removeBot(1));
    await until(() => s.loop.state().seats.length === 1, "the bot to go");
    s.ledger.externalLeave(0);
    await until(() => s.ledger.core.blindLevel === 0, "the blinds of creation");
    await until(() => s.loop.state().rules.bigBlind === before, "the page to show them");
    expect(s.loop.state()).toMatchObject({ houseBots: 1, votes: { botsOut: [] } });
    await s.loop.stop();
  });

  it("refuses a vote from a bot or a stranger, about a person, and past the limit", async () => {
    const s = table([{ seat: 0, stack: 500n, silentAction: true }, { seat: 1, stack: 500n, silentAction: true }], [1]);
    s.ledger.core.config = { ...s.ledger.core.config, maxBuyIn: s.ledger.core.config.bigBlind * 39n };
    await s.loop.start();
    expect(s.loop.startVote(s.at(1), raise)).toMatchObject({ ok: false, code: "NOT_SEATED" });
    expect(s.loop.startVote(`0x${"5".repeat(40)}`, raise)).toMatchObject({ ok: false, code: "NOT_SEATED" });
    expect(s.loop.startVote(s.at(0), removeBot(0))).toMatchObject({ ok: false, code: "REJECTED" });
    expect(s.loop.startVote(s.at(0), removeBot(5))).toMatchObject({ ok: false, code: "REJECTED" });
    expect(s.loop.state().votes).toMatchObject({ blinds: "max", nextBlinds: null });
    expect(s.loop.startVote(s.at(0), raise)).toMatchObject({ ok: false, code: "REJECTED" });
    await s.loop.stop(0);
  });

  it("leaves people who are offline off the roll", async () => {
    const s = table([{ seat: 0, stack: 500n }, { seat: 1, stack: 500n }], []);
    if (s.players[1]) s.players[1].online = false;
    await s.loop.start();
    s.ledger.core.config = { ...s.ledger.core.config, maxBuyIn: 100_000n };
    await until(() => s.loop.state().votes?.blinds === "open", "room to raise");
    s.loop.startVote(s.at(0), raise);
    expect(s.loop.state().votes?.last?.passed).toBe(true);
    await s.loop.stop();
  });

  it("names the seated people a running vote began without", async () => {
    const s = table([{ seat: 0, stack: 500n, silentAction: true }, { seat: 1, stack: 500n, silentAction: true }, { seat: 2, stack: 500n, silentAction: true }], [], { config: RICH });
    if (s.players[2]) s.players[2].online = false; // not on the roll, and no hand opens
    if (s.players[1]) s.players[1].online = true;
    await s.loop.start();
    s.loop.startVote(s.at(0), raise);
    expect(s.loop.state().votes?.open).toMatchObject({ voters: ["alice", "bob"], late: ["carol"] });
    await s.loop.stop(0);
  });

  it("offers no blinds vote on a contract without it, and still removes bots", async () => {
    const s = table([{ seat: 0, stack: 5_000n }, { seat: 1, stack: 5_000n }], [1], { config: RICH });
    s.ledger.core.blindLevel = null;
    await s.loop.start();
    expect(s.loop.state().votes).toMatchObject({ blinds: "fixed", nextBlinds: null });
    expect(s.loop.startVote(s.at(0), raise)).toMatchObject({ ok: false, code: "REJECTED" });
    s.loop.startVote(s.at(0), removeBot(1));
    await until(() => s.loop.state().seats.length === 1, "the bot to go");
    await s.loop.stop();
    expect(s.ledger.core.sent).not.toContain("setBlindLevel");
  });

  it("does not spin when the chain refuses the new blinds", async () => {
    const s = table([{ seat: 0, stack: 5_000n }], [], { config: RICH });
    s.ledger.setBlindLevel = () => Promise.resolve(null);
    const load = vi.spyOn(s.ledger, "loadTable");
    await s.loop.start();
    s.loop.startVote(s.at(0), raise);
    expect(s.loop.state().votes?.blinds).toBe("agreed");
    await new Promise((r) => setTimeout(r, 100));
    const reads = load.mock.calls.length;
    await new Promise((r) => setTimeout(r, 100));
    expect(load.mock.calls.length - reads).toBeLessThan(15);
    await s.loop.stop();
    expect(s.ledger.core.halted).toBeNull();
  });

  it("tries again when a lagging node refuses the new blinds, on the way up and on the way back", async () => {
    const s = table([{ seat: 0, stack: 5_000n, silentAction: true }], [], { config: RICH });
    const real = s.ledger.setBlindLevel.bind(s.ledger);
    let refusals = 2;
    s.ledger.setBlindLevel = (id, level) => (refusals-- > 0 ? Promise.resolve(null) : real(id, level));
    await s.loop.start();
    s.loop.startVote(s.at(0), raise);
    await until(() => s.ledger.core.blindLevel === 1, "the raise");
    refusals = 2;
    s.ledger.externalLeave(0);
    await until(() => s.ledger.core.blindLevel === 0, "the blinds of creation");
    await s.loop.stop();
  });

  it("needs a proven session key on the game channel", async () => {
    const s = table([{ seat: 0, stack: 500n, silentAction: true }], [], { config: RICH });
    await s.loop.start();
    const sent: { type: string; code?: string }[] = [];
    const hub = new TableHub({ chain: s.ledger, loops: new Map([[1, s.loop]]), identity: async () => null });
    const handle = hub.connect({ send: (m) => void sent.push(m as { type: string }), close: () => undefined } satisfies Connection);
    await handle.receive(JSON.stringify(raise));
    await handle.receive(JSON.stringify({ type: "castVote", table: 1, voteId: "x", yes: true }));
    await handle.receive(JSON.stringify({ type: "startVote", table: 1, motion: { kind: "halve" } }));
    expect(sent.slice(1).map((m) => m.code)).toEqual(["NOT_AUTHENTICATED", "NOT_AUTHENTICATED", "BAD_MESSAGE"]);
    await s.loop.stop(0);
  });
});
