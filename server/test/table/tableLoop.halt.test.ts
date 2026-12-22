import { Phase } from "@telcoinpoker/shared";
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
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe("a halted table", () => {
  it("stays halted: no status change, buy-ins refused with HALTED, no hand in the public state", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
      { seat: 2, stack: 500n },
    ]));
    const [alice, , carol] = s.players;
    if (alice === undefined || carol === undefined) throw new Error("players");
    s.ledger.core.seats.delete(2);
    alice.online = false;
    await s.loop.start();
    await until(() => s.loop.status === "idle", "the table to idle");

    // A relayed call reaches a halted relayer while the table idles.
    s.ledger.core.halted = "relayer stopped";
    expect(await s.loop.requestBuyIn(carol.address, buyInMsg(2))).toEqual({ ok: true });
    await until(() => s.loop.status === "halted", "the table to halt");

    // Both seats could play now; a halted table must not try.
    alice.online = true;
    s.loop.clientOnline();
    await pause(80); // several idle polls (15 ms each)

    expect(s.loop.status).toBe("halted");
    expect(s.sink.lastState().status).toBe("halted");
    expect(s.sink.lastState().hand).toBeNull();
    expect(await s.loop.requestBuyIn(carol.address, buyInMsg(2))).toMatchObject({ ok: false, code: "HALTED" });

    // A leave is refused with the way out; the buy-in text stays short.
    const buyIn = await s.loop.requestBuyIn(carol.address, buyInMsg(2));
    expect(buyIn).toMatchObject({ ok: false, code: "HALTED", message: "This table is halted." });
    const leave = await s.loop.requestLeave(alice.address, { type: "leave", table: 1, nonce: "1", deadline: farDeadline(), signature: SIG });
    expect(leave).toMatchObject({
      ok: false,
      code: "HALTED",
      message: "This table is halted. Leave from your own wallet: open Table menu, If the table stops, Leave from my wallet.",
    });
  });

  it("stays halted when the halt arrives while recovery reads the open hand", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n },
      { seat: 2, stack: 500n },
    ]));
    const carol = s.players[2];
    if (carol === undefined) throw new Error("players");
    s.ledger.core.seats.delete(2);
    s.ledger.core.openHandId = 5n; // an earlier process left a hand open
    let release = (): void => undefined;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    s.ledger.handStatus = async () => {
      await slow;
      return { phase: Phase.Opened, lastProgress: 0, actorSeat: null };
    };
    await s.loop.start();
    s.ledger.core.halted = "relayer stopped";
    expect(await s.loop.requestBuyIn(carol.address, buyInMsg(2))).toEqual({ ok: true });
    await until(() => s.loop.status === "halted", "the table to halt");
    release();
    await pause(80);
    expect(s.loop.status).toBe("halted");
    expect(s.sink.lastState().status).toBe("halted");
  });
});
