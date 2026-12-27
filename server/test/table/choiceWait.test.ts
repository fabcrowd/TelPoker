// The next hand waits for a seated, connected person who may still show or muck (PLAN 3.12 "Show and muck"). Times are the real
// ones divided by ten: a 400 ms pause, and at most 800 ms in all while a choice is open.
import { afterEach, describe, expect, it } from "vitest";
import { CHOICE_GAPS, DEFAULT_LOOP_OPTIONS } from "../../src/table/types";
import { folder, setup, type PlayerSpec, type Scenario, until } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

const GAP = 400;
const CHOICE = 800;
const two: PlayerSpec[] = [{ seat: 0, stack: 500n, strategy: folder }, { seat: 1, stack: 500n, strategy: folder }];

/** Everyone folds: the winner is the one person with a live hand to show or muck. */
async function settled(options: Parameters<typeof setup>[1] = {}) {
  const s = (current = setup(two, { handGapMs: GAP, showCardsMs: 250, ...options }));
  await s.loop.start();
  await until(() => s.sink.results().length >= 1, "the first result");
  const { sent, sentAt } = s.ledger.core;
  const settledAt = sentAt[sent.indexOf("settle")] as number;
  const result = s.loop.state().lastResult!;
  const player = (folded: boolean) => s.players.find((p) => p.spec.seat === result.seats.find((x) => x.folded === folded)!.seat)!;
  /** Milliseconds from the settle to the second openHand. */
  const opened = async (): Promise<number> => {
    await until(() => sent.filter((k) => k === "openHand").length >= 2, "the second hand");
    return (sentAt[sent.lastIndexOf("openHand")] as number) - settledAt;
  };
  const at = async (ms: number): Promise<void> => void (await new Promise((r) => setTimeout(r, settledAt + ms - Date.now())));
  const say = (who: { address: `0x${string}` }, cards: [boolean, boolean], handId = result.handId) => s.loop.showCards(who.address, { type: "showCards", table: 1, handId, cards });
  return { s, opened, at, say, winner: player(false), loser: player(true) };
}

describe("the wait for show or muck", () => {
  it("is twice the pause after the settle, so 8 s with the usual 4 s", () => {
    expect(DEFAULT_LOOP_OPTIONS.handGapMs).toBe(4_000);
    expect(CHOICE_GAPS * DEFAULT_LOOP_OPTIONS.handGapMs).toBe(8_000);
  });

  it("keeps a card shown late up for its whole time", async () => {
    const { opened, at, say, winner } = await settled();
    await at(700);
    say(winner, [true, false]);
    const ms = await opened();
    expect(ms).toBeGreaterThanOrEqual(945);
    expect(ms).toBeLessThan(CHOICE + 250 + 200);
  });

  it("never waits past the choice's end and one shown card's time, however the cards are shown", async () => {
    const { opened, at, say, winner } = await settled({ showCardsMs: 300 });
    await at(600);
    say(winner, [true, false]);
    await at(780);
    say(winner, [false, true]);
    const ms = await opened();
    expect(ms).toBeGreaterThanOrEqual(1075);
    expect(ms).toBeLessThan(CHOICE + 300 + 100);
  });

  it("gives a folded hand shown late no more than the usual cap", async () => {
    const { opened, at, say, loser } = await settled();
    await at(700);
    say(loser, [true, false]);
    expect(await opened()).toBeLessThan(CHOICE + 100);
  });

  it("holds nothing for a player who closed this table and watches another", async () => {
    const { s, winner } = await settled();
    const watching = s.sink.isWatching.bind(s.sink);
    s.sink.isWatching = (owner, table) => owner.toLowerCase() !== winner.address.toLowerCase() && watching(owner, table);
    const settledAt = s.ledger.core.sentAt[s.ledger.core.sent.indexOf("settle")] as number;
    await until(() => s.sink.results().length >= 1 && s.ledger.core.sent.filter((k) => k === "openHand").length >= 2, "the second hand");
    expect(Date.now() - settledAt).toBeLessThan(CHOICE - 50);
  });

  it("holds the next hand while a choice is open, and not longer than its limit", async () => {
    const { opened } = await settled();
    const ms = await opened();
    expect(ms).toBeGreaterThanOrEqual(CHOICE - 5);
    expect(ms).toBeLessThan(CHOICE + 250);
  });

  it("keeps the usual pause when the choice is made early", async () => {
    const { opened, at, say, winner } = await settled();
    await at(150);
    expect(say(winner, [false, false])).toEqual({ ok: true });
    const ms = await opened();
    expect(ms).toBeGreaterThanOrEqual(GAP - 5);
    expect(ms).toBeLessThan(CHOICE - 100);
  });

  it("opens right away when the choice is made after the usual pause", async () => {
    const { opened, at, say, winner } = await settled();
    await at(600);
    say(winner, [false, false]);
    const ms = await opened();
    expect(ms).toBeGreaterThanOrEqual(595);
    expect(ms).toBeLessThan(CHOICE - 50);
  });

  it("still gives a shown card its own time", async () => {
    const { opened, at, say, winner } = await settled();
    await at(300);
    say(winner, [true, false]);
    const ms = await opened();
    expect(ms).toBeGreaterThanOrEqual(545);
    expect(ms).toBeLessThan(CHOICE - 50);
  });

  it("is not ended by a folded hand, nor by a muck for another hand", async () => {
    const { opened, say, winner, loser } = await settled();
    expect(say(loser, [false, false])).toEqual({ ok: true });
    expect(say(winner, [false, false], "1")).toEqual({ ok: true });
    expect(await opened()).toBeGreaterThanOrEqual(CHOICE - 5);
  });

  it("holds nothing for a house bot", async () => {
    // Who wins is known only now, so the winner is named a house bot during the wait.
    const bots = new Set<string>();
    const { opened, winner } = await settled({ houseBots: bots });
    bots.add(winner.address.toLowerCase());
    expect(await opened()).toBeLessThan(CHOICE - 100);
  });

  it("holds nothing for a player who is offline", async () => {
    const { s, winner } = await settled();
    const online = s.sink.isOnline.bind(s.sink);
    // No hand opens with a seat offline, so the end of the wait shows as the table going idle.
    s.sink.isOnline = (owner) => owner.toLowerCase() !== winner.address.toLowerCase() && online(owner);
    const settledAt = s.ledger.core.sentAt[s.ledger.core.sent.indexOf("settle")] as number;
    await until(() => s.loop.status === "idle", "the wait to end");
    expect(Date.now() - settledAt).toBeLessThan(CHOICE - 50);
  });
});
