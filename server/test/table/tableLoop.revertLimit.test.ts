import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setup, until, type Scenario } from "./harness";

let current: Scenario | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T12:00:00Z") });
});
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
  vi.useRealTimers();
});

const SIG = `0x${"11".repeat(65)}` as const;
const buyIn = (seat: number, nonce: string) => ({
  type: "buyIn" as const, table: 1, seat, amount: "500", nonce, deadline: Math.floor(Date.now() / 1000) + 3600, signature: SIG,
});
const WINDOW_MS = 10 * 60_000;

describe("an owner whose relayed requests keep reverting", () => {
  it("is refused with RATE_LIMITED after two reverts, without reaching the chain; others are unaffected; the window expires", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
      { seat: 2, stack: 500n },
      { seat: 3, stack: 500n },
    ]));
    const [, , carol, dave] = s.players;
    if (carol === undefined || dave === undefined) throw new Error("players");
    s.ledger.core.seats.delete(2);
    s.ledger.core.seats.delete(3);
    await s.loop.start();
    const buyIns = (): number => s.ledger.core.sent.filter((k) => k === "buyIn").length;

    for (const nonce of ["1", "2"]) {
      s.ledger.core.failNext.add("buyIn");
      const before = carol.inbox.filter((m) => m.type === "error").length;
      expect(await s.loop.requestBuyIn(carol.address, buyIn(2, nonce))).toEqual({ ok: true });
      await until(() => carol.inbox.filter((m) => m.type === "error").length > before, "the revert to reach the owner");
      await until(() => s.sink.lastState().pending.length === 0, "the pending item to clear");
    }
    expect(buyIns()).toBe(2);

    expect(await s.loop.requestBuyIn(carol.address, buyIn(2, "3"))).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(buyIns()).toBe(2);

    expect(await s.loop.requestBuyIn(dave.address, buyIn(3, "1"))).toEqual({ ok: true });
    await until(() => s.ledger.core.seats.has(3), "dave's buy-in");

    vi.setSystemTime(Date.now() + WINDOW_MS + 1_000);
    expect(await s.loop.requestBuyIn(carol.address, buyIn(2, "4"))).toEqual({ ok: true });
    await until(() => s.ledger.core.seats.has(2), "carol's buy-in after the window");
    expect(s.ledger.core.halted).toBeNull();
  });
});
