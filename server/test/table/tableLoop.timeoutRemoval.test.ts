import { actionTypedData, pokerDomain } from "@telcoinpoker/shared";
import type { Address } from "viem";
import { afterEach, describe, expect, it } from "vitest";
import type { SeatTurns } from "../../src/table/handPlay";
import { createHandIdGenerator, MAX_TIMED_OUT_HANDS, TableLoop, TimeoutStreaks } from "../../src/table/tableLoop";
import type { ChainSeat, SettledHand } from "../../src/table/types";
import { LEDGER } from "./fakeLedger";
import { TEST_LOOP_OPTIONS, setup, until, type PlayerSpec, type Scenario, type TestPlayer } from "./harness";

const A: Address = "0x00000000000000000000000000000000000000f1";
const B: Address = "0x00000000000000000000000000000000000000f2";
const turns = (seat: number, owner: Address, acted: boolean): SeatTurns => ({ seat, owner, acted });
const seated = (seat: number, owner: Address): ChainSeat => ({ seat, owner, stack: 100n, leaving: false });

describe("TimeoutStreaks", () => {
  it("is due after two hands running in which every turn of the seat timed out", () => {
    expect(MAX_TIMED_OUT_HANDS).toBe(2);
    const streaks = new TimeoutStreaks();
    streaks.record([turns(1, A, false)]);
    expect(streaks.due()).toEqual([]);
    streaks.record([turns(1, A, false)]);
    expect(streaks.due()).toEqual([{ seat: 1, owner: A }]);
  });

  it("starts over when the seat acted by itself", () => {
    const streaks = new TimeoutStreaks();
    for (const acted of [false, true, false]) streaks.record([turns(1, A, acted)]);
    expect(streaks.due()).toEqual([]);
    streaks.record([turns(1, A, false)]);
    expect(streaks.due()).toEqual([{ seat: 1, owner: A }]);
  });

  it("does not change in a hand without a turn for the seat", () => {
    const streaks = new TimeoutStreaks();
    streaks.record([turns(1, A, false)]);
    streaks.record([]);
    expect(streaks.due()).toEqual([]);
    streaks.record([turns(1, A, false)]);
    expect(streaks.due()).toEqual([{ seat: 1, owner: A }]);
  });

  it("counts two seats apart", () => {
    const streaks = new TimeoutStreaks();
    streaks.record([turns(1, A, false), turns(2, B, true)]);
    streaks.record([turns(1, A, false), turns(2, B, false)]);
    expect(streaks.due()).toEqual([{ seat: 1, owner: A }]);
    streaks.record([turns(2, B, false)]);
    expect(streaks.due()).toEqual([{ seat: 1, owner: A }, { seat: 2, owner: B }]);
  });

  it("forgets a seat that was given up, and never passes its count to the next owner", () => {
    const streaks = new TimeoutStreaks();
    streaks.record([turns(1, A, false), turns(2, B, false)]);
    streaks.retain([seated(2, B)]);
    streaks.record([turns(1, A, false), turns(2, A, false)]);
    expect(streaks.due()).toEqual([]);
  });
});

let current: Scenario | null = null;
let second: TableLoop | null = null;
afterEach(async () => {
  await second?.stop();
  await current?.loop.stop();
  second = null;
  current = null;
});

const SIG = `0x${"11".repeat(65)}` as const;
const REASON = "You timed out two hands in a row, so you were removed from the table. Your chips are in your lobby balance.";
const three = (bob: Partial<PlayerSpec> = { silentAction: true }): PlayerSpec[] => [
  { seat: 0, stack: 500n },
  { seat: 1, stack: 500n, ...bob },
  { seat: 2, stack: 500n },
];
const dealtIn = (s: Scenario): number[][] => [...s.ledger.core.hands.values()].map((h) => h.snapshot.seats);
const removals = (s: Scenario): number => s.ledger.core.sent.filter((k) => k === "removeSeat").length;
const removedNotices = (s: Scenario, player: number): string[] =>
  (s.players[player]?.inbox ?? []).flatMap((m) => (m.type === "error" && m.code === "REMOVED" ? [m.message] : []));
const askToLeave = (s: Scenario, player: number) =>
  s.loop.requestLeave(s.players[player]?.address as Address, { type: "leave", table: 1, nonce: "1", deadline: Math.floor(Date.now() / 1000) + 3600, signature: SIG });

describe("a seat that keeps timing out", () => {
  it("is removed after two hands, before the third opens, and the others play on", async () => {
    const s = (current = setup(three(), { config: { actTimeout: 1 } }));
    const openAtRemoval: bigint[] = [];
    let stackAtRemoval = 0n;
    const removeSeat = s.ledger.removeSeat.bind(s.ledger);
    s.ledger.removeSeat = (table, seat) => {
      openAtRemoval.push(s.ledger.core.openHandId);
      stackAtRemoval = s.ledger.core.seats.get(seat)?.stack ?? 0n;
      return removeSeat(table, seat);
    };
    await s.loop.start();
    await until(() => dealtIn(s).length >= 3, "a third hand", 40_000);

    expect(dealtIn(s).slice(0, 3)).toEqual([[0, 1, 2], [0, 1, 2], [0, 2]]);
    expect(openAtRemoval).toEqual([0n]);
    expect(removedNotices(s, 1)).toEqual([REASON]);
    expect(s.ledger.core.seats.has(1)).toBe(false);
    expect(s.ledger.core.lobby.get(s.players[1]?.address.toLowerCase() as string)).toBe(stackAtRemoval);
    expect(stackAtRemoval).toBeGreaterThan(0n);
    expect(s.sink.lastState().seats.map((x) => x.seat)).toEqual([0, 2]);
    expect(s.loop.status).not.toBe("halted");
  }, 45_000);

  it("stays when it acts by itself in the second hand", async () => {
    // Silent in every hand but the second.
    const specs = three();
    Object.defineProperty(specs[1], "silentAction", { get: () => s.ledger.core.hands.size !== 2 });
    const s: Scenario = (current = setup(specs, { config: { actTimeout: 1 } }));
    await s.loop.start();
    await until(() => dealtIn(s).length >= 4, "a fourth hand", 40_000);

    expect(dealtIn(s).slice(0, 4)).toEqual([[0, 1, 2], [0, 1, 2], [0, 1, 2], [0, 1, 2]]);
    expect(removals(s)).toBe(0);
  }, 45_000);

  it("stays when it answered in time but the chain did not, and is told to try again", async () => {
    // Bob's actions are signed here, not by the scripted player, which throws on a refusal.
    const s = (current = setup(three(), { config: { actTimeout: 1 } }));
    const bob = s.players[1] as TestPlayer;
    const simulate = s.ledger.simulate.bind(s.ledger);
    let bobActs = false;
    s.ledger.simulate = (call) => (call.kind === "act" && bobActs ? Promise.reject(new Error("fetch failed")) : simulate(call));
    const replies: unknown[] = [];
    const answered = new Set<string>();
    const publish = s.sink.publish.bind(s.sink);
    const answer = async (handId: string, seq: number): Promise<void> => {
      const deadline = Math.floor(Date.now() / 1000) + 3600;
      const typed = actionTypedData(pokerDomain(2017, LEDGER), { table: 1, handId: BigInt(handId), seq, action: 0, amount: 0n, deadline: BigInt(deadline) });
      const signature = await bob.session.signTypedData(typed);
      bobActs = true;
      try {
        replies.push(await s.loop.submitAction(bob.address, { type: "action", table: 1, handId, seq, action: 0, amount: "0", deadline, signature }));
      } catch (error) {
        replies.push(error);
      } finally {
        bobActs = false;
      }
    };
    s.sink.publish = (table, msg) => {
      publish(table, msg);
      const hand = msg.type === "state" ? msg.state.hand : null;
      if (!hand?.turn || hand.turn.seat !== 1 || answered.has(`${hand.handId}:${hand.turn.seq}`)) return;
      answered.add(`${hand.handId}:${hand.turn.seq}`);
      void answer(hand.handId, hand.turn.seq);
    };
    await s.loop.start();
    await until(() => dealtIn(s).length >= 3, "a third hand", 40_000);

    expect(dealtIn(s).slice(0, 3)).toEqual([[0, 1, 2], [0, 1, 2], [0, 1, 2]]);
    expect(removals(s)).toBe(0);
    expect(replies.length).toBeGreaterThanOrEqual(2);
    for (const reply of replies) expect(reply).toEqual({ ok: false, code: "REJECTED", message: "The chain did not answer. Try again." });
    expect(s.loop.status).not.toBe("halted");
  }, 45_000);

  it("is removed when the chain would refuse its actions two hands running", async () => {
    const s = (current = setup(three(), { config: { actTimeout: 1 } }));
    const bob = s.players[1] as TestPlayer;
    const simulate = s.ledger.simulate.bind(s.ledger);
    let bobActs = false;
    s.ledger.simulate = (call) => (call.kind === "act" && bobActs ? Promise.resolve("Expired") : simulate(call));
    const replies: unknown[] = [];
    const answered = new Set<string>();
    const publish = s.sink.publish.bind(s.sink);
    const answer = async (handId: string, seq: number): Promise<void> => {
      const deadline = Math.floor(Date.now() / 1000) + 3600;
      const typed = actionTypedData(pokerDomain(2017, LEDGER), { table: 1, handId: BigInt(handId), seq, action: 0, amount: 0n, deadline: BigInt(deadline) });
      const signature = await bob.session.signTypedData(typed);
      bobActs = true;
      try {
        replies.push(await s.loop.submitAction(bob.address, { type: "action", table: 1, handId, seq, action: 0, amount: "0", deadline, signature }));
      } finally {
        bobActs = false;
      }
    };
    s.sink.publish = (table, msg) => {
      publish(table, msg);
      const hand = msg.type === "state" ? msg.state.hand : null;
      if (!hand?.turn || hand.turn.seat !== 1 || answered.has(`${hand.handId}:${hand.turn.seq}`)) return;
      answered.add(`${hand.handId}:${hand.turn.seq}`);
      void answer(hand.handId, hand.turn.seq);
    };
    await s.loop.start();
    await until(() => dealtIn(s).length >= 3, "a third hand", 40_000);

    expect(replies.length).toBeGreaterThanOrEqual(2);
    for (const reply of replies) expect(reply).toEqual({ ok: false, code: "REJECTED", message: "The chain would refuse that action: Expired" });
    expect(dealtIn(s).slice(0, 3)).toEqual([[0, 1, 2], [0, 1, 2], [0, 2]]);
    expect(removedNotices(s, 1)).toEqual([REASON]);
    expect(s.loop.status).not.toBe("halted");
  }, 45_000);

  it("is removed when the actions sent for it are not signed by its session key", async () => {
    const s = (current = setup(three(), { config: { actTimeout: 1 } }));
    const bob = s.players[1] as TestPlayer;
    const codes: string[] = [];
    const publish = s.sink.publish.bind(s.sink);
    s.sink.publish = (table, msg) => {
      publish(table, msg);
      const hand = msg.type === "state" ? msg.state.hand : null;
      if (!hand?.turn || hand.turn.seat !== 1) return;
      const deadline = Math.floor(Date.now() / 1000) + 3600;
      const forged = { type: "action" as const, table: 1, handId: hand.handId, seq: hand.turn.seq, action: 0, amount: "0", deadline, signature: SIG };
      void s.loop.submitAction(bob.address, forged).then((reply) => codes.push(reply.ok ? "OK" : reply.code));
    };
    await s.loop.start();
    await until(() => dealtIn(s).length >= 3, "a third hand", 40_000);

    expect(codes).toContain("AUTH_FAILED");
    expect(dealtIn(s)[2]).toEqual([0, 2]);
  }, 45_000);

  it("counts a timeout sent from a wallet, and a hand without a turn in between changes nothing", async () => {
    const s = (current = setup([{ seat: 0, stack: 500n, silentAction: true }, { seat: 1, stack: 500n, silentAction: true }], { config: { actTimeout: 1 } }));
    // Heads-up: the first to act stays silent and is timed out by someone else before the server does it, so the other seat gets no turn.
    const timedOut = new Set<string>();
    const publish = s.sink.publish.bind(s.sink);
    s.sink.publish = (table, msg) => {
      publish(table, msg);
      const hand = msg.type === "state" ? msg.state.hand : null;
      if (!hand?.turn || timedOut.has(hand.handId)) return;
      timedOut.add(hand.handId);
      s.ledger.externalTimeout(BigInt(hand.handId));
    };
    await s.loop.start();
    await until(() => removals(s) > 0, "a removal", 15_000);
    await until(() => s.sink.lastState().seats.length === 1, "the free seat to be shown");

    const actors = [...s.ledger.core.acted.values()].map((events) => events.map((e) => e.seat));
    const first = actors[0]?.[0] as number;
    expect(actors).toEqual([[first], [1 - first], [first]]);
    expect(s.ledger.core.seats.has(first)).toBe(false);
    expect(removedNotices(s, first)).toEqual([REASON]);
    expect(removedNotices(s, 1 - first)).toEqual([]);
  }, 20_000);

  it("is not removed again when it asked to leave during its second hand", async () => {
    const s = (current = setup(three(), { config: { actTimeout: 1 } }));
    await s.loop.start();
    await until(() => dealtIn(s).length === 2 && s.sink.lastState().hand?.turn?.seat === 1, "its turn in the second hand", 30_000);
    expect(await askToLeave(s, 1)).toEqual({ ok: true });
    await until(() => dealtIn(s).length >= 3, "a third hand", 30_000);

    expect(dealtIn(s)[2]).toEqual([0, 2]);
    expect(removals(s)).toBe(0);
    expect(removedNotices(s, 1)).toEqual([]);
    expect(s.loop.status).not.toBe("halted");
  }, 45_000);

  it("is not removed again when its leave is relayed right after the second hand", async () => {
    const hands: SettledHand[] = [];
    const replies: Promise<unknown>[] = [];
    const recorder = {
      record: (hand: SettledHand): void => {
        if (hands.push(hand) === 2) replies.push(askToLeave(s, 1));
      },
    };
    const s: Scenario = (current = setup(three(), { config: { actTimeout: 1 } }, undefined, undefined, recorder));
    await s.loop.start();
    await until(() => dealtIn(s).length >= 3, "a third hand", 40_000);

    expect(await Promise.all(replies)).toEqual([{ ok: true }]);
    expect(dealtIn(s)[2]).toEqual([0, 2]);
    expect(removals(s)).toBe(0);
    expect(s.ledger.core.halted).toBeNull();
  }, 45_000);

  it("starts from zero after a server restart", async () => {
    const s = (current = setup(three(), { config: { actTimeout: 1 } }));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the first hand", 20_000);
    await s.loop.stop();
    const before = s.ledger.core.hands.size;

    second = new TableLoop({
      table: 1,
      chain: s.ledger.fork(),
      sink: s.sink,
      identity: async () => ({ username: "x", country: "US" }),
      handIds: createHandIdGenerator(),
      options: TEST_LOOP_OPTIONS,
    });
    s.sink.setLoop(second);
    await second.start();
    await until(() => dealtIn(s).length >= before + 2, "two hands after the restart", 30_000);
    expect(dealtIn(s)[before + 1]).toEqual([0, 1, 2]);
    expect(removals(s)).toBe(0);
  }, 60_000);
});
