import { afterEach, describe, expect, it } from "vitest";
import { setup, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

const SIG = `0x${"11".repeat(65)}` as const;
const farDeadline = (): number => Math.floor(Date.now() / 1000) + 3600;
const buyInMsg = (seat: number) => ({ type: "buyIn" as const, table: 1, seat, amount: "500", nonce: "1", deadline: farDeadline(), signature: SIG });
const leaveMsg = { type: "leave" as const, table: 1, nonce: "2", signature: SIG };
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The players' own wallets can make a queued buy-in or leave revert after its simulation passed. */
describe("a relayed player call that reverts after its simulation passed", () => {
  it("fails that buy-in alone: no halt, no pending item, no phantom seat, an error for the owner, and hands go on", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
      { seat: 2, stack: 500n },
    ]));
    const [, , carol] = s.players;
    if (carol === undefined) throw new Error("players");
    s.ledger.core.seats.delete(2); // carol has no seat yet
    s.ledger.core.failNext.add("buyIn");
    await s.loop.start();
    expect(await s.loop.requestBuyIn(carol.address, buyInMsg(2))).toEqual({ ok: true });
    await until(() => carol.inbox.some((m) => m.type === "error"), "an error for the owner");
    expect(carol.inbox.find((m) => m.type === "error")).toMatchObject({ code: "REJECTED", table: 1 });

    expect(s.loop.status).not.toBe("halted");
    expect(s.ledger.core.halted).toBeNull();
    expect(s.sink.lastState().pending).toEqual([]);
    expect(s.ledger.core.seats.has(2)).toBe(false);
    expect(s.sink.lastState().seats.some((seat) => seat.seat === 2)).toBe(false);
    await until(() => s.sink.results().length >= 1, "a hand for the other seats");
    // The same player can ask again, and now it goes through.
    expect(await s.loop.requestBuyIn(carol.address, buyInMsg(2))).toEqual({ ok: true });
    await until(() => s.ledger.core.seats.has(2), "the second buy-in");
    expect(s.ledger.core.halted).toBeNull();
  });

  it("fails that leave alone: no halt, no pending item, the seat stays, and the owner is told", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
      { seat: 2, stack: 500n },
    ]));
    const carol = s.players[2];
    if (carol === undefined) throw new Error("players");
    s.ledger.core.failNext.add("requestLeave");
    await s.loop.start();
    expect(await s.loop.requestLeave(carol.address, { ...leaveMsg, deadline: farDeadline() })).toEqual({ ok: true });
    await until(() => carol.inbox.some((m) => m.type === "error"), "an error for the owner");
    await pause(60);

    expect(s.loop.status).not.toBe("halted");
    expect(s.ledger.core.halted).toBeNull();
    expect(s.sink.lastState().pending).toEqual([]);
    expect(s.ledger.core.seats.has(2)).toBe(true);
    await until(() => s.sink.results().length >= 1, "a hand still opens");
  });

  it("halts the table and the relayer when the adapter gives up on openHand", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
    ]));
    s.ledger.openHand = () => Promise.reject(new Error("openHand reverted 3 times in a row at table 1"));
    await s.loop.start();
    await until(() => s.loop.status === "halted", "the table to halt");
    expect(s.sink.lastState().haltReason).toContain("3 times in a row");
    expect(s.ledger.core.halted).toContain("3 times in a row");
  });

  it("still halts the table when a hand call reverts", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
    ]));
    s.ledger.core.failNext.add("startHand");
    await s.loop.start();
    await until(() => s.loop.status === "halted", "the table to halt");
    expect(s.sink.lastState().haltReason).toContain("startHand reverted");
  });
});
