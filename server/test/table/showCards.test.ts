// Which hands lie face up: tabled all-in hands, the showdown order, and a player's own Show (PLAN 3.12 "Show and muck").
import type { HandActionView, HandResultSeat, PublicTableState } from "@telcoinpoker/shared";
import { applyAction, applyDeal, openHand, postBlind, type HandState } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it } from "vitest";
import { describeAction } from "../../src/table/handView";
import { allInRunOut, shownAtShowdown } from "../../src/table/showdown";
import { callStation, folder, setup, shover, until, type PlayerSpec, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

const states = (s: Scenario): PublicTableState[] => s.sink.publicLog.flatMap((m) => (m.type === "state" ? [m.state] : []));
const play = async (specs: PlayerSpec[], options = {}): Promise<Scenario> => {
  const s = (current = setup(specs, { handGapMs: 5_000, ...options }));
  await s.loop.start();
  await until(() => s.sink.results().length >= 1, "the first result");
  return s;
};
const row = (s: Scenario, seat: number): HandResultSeat => s.loop.state().lastResult?.seats.find((x) => x.seat === seat) as HandResultSeat;

describe("an all-in hand with no more betting", () => {
  const allIn: PlayerSpec[] = [{ seat: 0, stack: 500n, strategy: shover }, { seat: 1, stack: 500n, strategy: shover }, { seat: 2, stack: 500n, strategy: folder }];

  it("tables the live hands with the whole board, before the settle, and never the folded one", async () => {
    const s = await play(allIn);
    const withHoles = states(s).filter((x) => x.hand !== null && x.seats.some((seat) => seat.hole !== undefined));
    expect(withHoles.length).toBeGreaterThan(0);
    for (const x of withHoles) {
      expect(x.hand?.board).toHaveLength(5);
      expect(x.hand?.turn).toBeNull();
      expect(x.seats.filter((seat) => seat.hole !== undefined).every((seat) => !seat.folded)).toBe(true);
    }
    const seen = withHoles[0]?.seats.filter((seat) => seat.hole !== undefined) ?? [];
    expect(seen).toHaveLength(2);
    for (const seat of seen) expect(seat.hole).toEqual(row(s, seat.seat).hole);
    // The very state that shows the board shows the hands, so the page can turn the hands first.
    expect(states(s).find((x) => x.hand?.board.length === 5)).toBe(withHoles[0]);
    expect(states(s).some((x) => x.hand === null && x.seats.some((seat) => seat.hole !== undefined))).toBe(false);
  });

  it("shows both hands in the result, the loser's too", async () => {
    const s = await play(allIn);
    const live = s.loop.state().lastResult?.seats.filter((x) => !x.folded) ?? [];
    expect(live.map((x) => x.shown)).toEqual([[true, true], [true, true]]);
  });

  it("gives the page time for every street it turns", async () => {
    const s = await play(allIn.slice(0, 2), { handGapMs: 50, runoutStreetMs: 200 });
    const { sent, sentAt } = s.ledger.core;
    // A re-buy is not needed: whoever lost is out, so a second hand never opens. The pause itself is read from the idle state.
    const settledAt = sentAt[sent.indexOf("settle")] as number;
    await until(() => s.loop.status === "idle", "the pause to end");
    expect(Date.now() - settledAt).toBeGreaterThanOrEqual(600);
  });
});

describe("a hand that is checked or called down", () => {
  it("tables nothing before the settle", async () => {
    const s = await play([{ seat: 0, stack: 500n, strategy: callStation }, { seat: 1, stack: 500n, strategy: callStation }]);
    expect(states(s).some((x) => x.seats.some((seat) => seat.hole !== undefined))).toBe(false);
  });
});

describe("Show after the hand", () => {
  const uncontested: PlayerSpec[] = [{ seat: 0, stack: 500n, strategy: folder }, { seat: 1, stack: 500n, strategy: folder }];

  it("keeps the winner's hand mucked when everyone folded, and turns only the card the winner names", async () => {
    const s = await play(uncontested);
    const winner = s.loop.state().lastResult?.seats.find((x) => !x.folded) as HandResultSeat;
    const player = s.players.find((p) => p.spec.seat === winner.seat);
    const handId = s.loop.state().lastResult?.handId as string;
    expect(winner.shown).toEqual([false, false]);
    expect(s.loop.showCards(player!.address, { type: "showCards", table: 1, handId, cards: [false, true] })).toEqual({ ok: true });
    expect(row(s, winner.seat).shown).toEqual([false, true]);
    expect(s.sink.lastState().lastResult?.seats.find((x) => x.seat === winner.seat)?.shown).toEqual([false, true]);
    // A second Show adds the other card; a shown card never goes back down.
    s.loop.showCards(player!.address, { type: "showCards", table: 1, handId, cards: [true, false] });
    expect(row(s, winner.seat).shown).toEqual([true, true]);
  });

  it("lets a player show a folded hand, and never touches another seat", async () => {
    const s = await play(uncontested);
    const loser = s.loop.state().lastResult?.seats.find((x) => x.folded) as HandResultSeat;
    const player = s.players.find((p) => p.spec.seat === loser.seat);
    const handId = s.loop.state().lastResult?.handId as string;
    s.loop.showCards(player!.address, { type: "showCards", table: 1, handId, cards: [true, true] });
    expect(s.loop.state().lastResult?.seats.map((x) => x.shown?.[0])).toEqual(s.loop.state().lastResult?.seats.map((x) => x.seat === loser.seat));
  });

  it("refuses another hand and someone who was not in it", async () => {
    const s = await play(uncontested);
    const handId = s.loop.state().lastResult?.handId as string;
    const cards: [boolean, boolean] = [true, true];
    expect(s.loop.showCards(s.players[0]!.address, { type: "showCards", table: 1, handId: "1", cards })).toMatchObject({ code: "STALE" });
    expect(s.loop.showCards("0x00000000000000000000000000000000000000ff", { type: "showCards", table: 1, handId, cards })).toMatchObject({ code: "NOT_SEATED" });
  });

  it("holds the next hand for a shown card, but not for longer than one such pause", async () => {
    const s = await play(uncontested, { handGapMs: 150, showCardsMs: 300 });
    const { sent, sentAt } = s.ledger.core;
    const handId = s.loop.state().lastResult?.handId as string;
    const opened = (): number => sent.filter((k) => k === "openHand").length;
    // Both players keep showing one card after the other, for as long as the table lets them.
    let n = 0;
    while (opened() < 2) {
      s.loop.showCards(s.players[n % 2]!.address, { type: "showCards", table: 1, handId, cards: n < 2 ? [true, false] : [false, true] });
      n += 1;
      await new Promise((r) => setTimeout(r, 60));
    }
    const pause = (sentAt[sent.lastIndexOf("openHand")] as number) - (sentAt[sent.indexOf("settle")] as number);
    expect(pause).toBeGreaterThanOrEqual(300);
    expect(pause).toBeLessThan(900);
  });
});

describe("the showdown order", () => {
  const config = { smallBlind: 5n, bigBlind: 10n, rakeBps: 0, rakeCap: 0n };

  /** Plays three equal stacks to the river with checks and calls, then the river as `river` says. Position 0 has the button. */
  function toRiver(river: readonly (readonly [0 | 1 | 2 | 3, bigint])[], stacks = [1000n, 1000n, 1000n]): { engine: HandState; actions: HandActionView[] } {
    let state = openHand(config, stacks.map((stack, seat) => ({ seat, stack })), 2);
    state = postBlind(postBlind(state).state).state;
    state = applyDeal(state, 0);
    const actions: HandActionView[] = [];
    const act = (action: 0 | 1 | 2 | 3, amount = 0n): void => {
      const next = applyAction(state, { pos: state.toAct as number, action, amount });
      actions.push(describeAction(state, next, action, false));
      state = next;
    };
    act(2);
    act(2);
    act(1);
    for (const street of [1, 2]) {
      state = applyDeal(state, street);
      for (let i = 0; i < 3; i++) act(1);
    }
    state = applyDeal(state, 3);
    for (const [action, amount] of river) act(action, amount);
    return { engine: state, actions };
  }
  const shownWith = (scores: number[], winners: number[], hand: { engine: HandState; actions: HandActionView[] }): boolean[] => shownAtShowdown({ ...hand, scores, potWinners: new Set(winners) });

  it("starts left of the button when the river is checked, and a beaten hand after a better one may muck", () => {
    const checked = toRiver([[1, 0n], [1, 0n], [1, 0n]]);
    // Order: position 1, 2, then the button.
    expect(shownWith([1, 9, 5], [1], checked)).toEqual([false, true, false]);
    expect(shownWith([9, 1, 5], [0], checked)).toEqual([true, true, true]);
    expect(shownWith([9, 5, 1], [0], checked)).toEqual([true, true, false]);
  });

  it("starts with the last player to bet or raise the river, not with a caller", () => {
    // Position 1 checks, 2 bets, the button calls, 1 calls.
    const bet = toRiver([[1, 0n], [3, 100n], [2, 0n], [2, 0n]]);
    expect(shownWith([9, 5, 1], [0], bet)).toEqual([true, false, true]);
    // Position 1 bets and the button raises.
    const raised = toRiver([[3, 50n], [2, 0n], [3, 200n], [2, 0n], [2, 0n]]);
    expect(shownWith([9, 5, 1], [0], raised)).toEqual([true, false, false]);
  });

  it("shows a tie, and a hand that wins only a side pot", () => {
    const checked = toRiver([[1, 0n], [1, 0n], [1, 0n]]);
    expect(shownWith([5, 9, 9], [1, 2], checked)).toEqual([false, true, true]);
    expect(shownWith([5, 9, 7], [1, 2], checked)).toEqual([false, true, true]);
  });

  it("shows nothing when everyone else folded", () => {
    const folded = toRiver([[3, 100n], [0, 0n], [0, 0n]]);
    expect(shownWith([0, 9, 0], [1], folded)).toEqual([false, false, false]);
  });

  it("counts an all-in as closed only when at most one live player has chips left", () => {
    const callers = toRiver([[3, 990n], [2, 0n], [0, 0n]], [2000n, 1000n, 2000n]);
    expect(allInRunOut(callers.engine)).toBe(true);
    expect(shownWith([0, 1, 9], [2], callers)).toEqual([false, true, true]);
    const sidePot = toRiver([[3, 990n], [2, 0n], [2, 0n]], [2000n, 1000n, 2000n]);
    expect(allInRunOut(sidePot.engine)).toBe(false);
  });
});

describe("a blind that puts a player all in", () => {
  it("says that the cards are dealt before the board runs out, and tables both hands with it", async () => {
    const s = await play([{ seat: 0, stack: 5n, strategy: callStation }, { seat: 1, stack: 5n, strategy: callStation }]);
    const live = states(s).filter((x) => x.hand !== null);
    const ranOut = live.findIndex((x) => x.hand?.board.length === 5);
    expect(live[ranOut]?.seats.map((x) => x.hole?.length)).toEqual([2, 2]);
    expect(live.slice(0, ranOut).some((x) => x.hand?.board.length === 0 && (x.hand.actions?.length ?? 0) >= 2)).toBe(true);
  });
});
