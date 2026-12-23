import { Phase } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createHandIdGenerator, TableLoop } from "../../src/table/tableLoop";
import { TEST_LOOP_OPTIONS, setup, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

const FEE = 10n;
const three = [
  { seat: 0, stack: 500n },
  { seat: 1, stack: 500n },
  { seat: 2, stack: 500n },
];
const sum = (xs: Iterable<bigint>): bigint => [...xs].reduce((a, b) => a + b, 0n);
const settledHands = (s: Scenario): number => [...s.ledger.core.hands.values()].filter((h) => h.done === Phase.Settled).length;

/** Every wei of the start: seat stacks, lobby balances, rake and hand fees, claimed or not. */
const everything = (s: Scenario): bigint => {
  const { core } = s.ledger;
  return sum([...core.seats.values()].map((x) => x.stack)) + sum(core.lobby.values()) + core.unswept + core.swept + core.unclaimed + core.claimed;
};

describe("hand fee", () => {
  it("settles fee hands with the right stacks and fees in the result, and the table keeps the fees", async () => {
    const s = (current = setup(three, { config: { handFee: FEE }, sweepEveryRakedHands: 1_000 }));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the first hand");
    const r = s.sink.results()[0];
    expect(r?.voided).toBe(false);
    expect(r?.handFeeTotal).toBe((FEE * 3n).toString());
    expect(r?.seats.map((x) => x.handFee)).toEqual(["10", "10", "10"]);
    // The loop stays up; stop it between hands so the books can be read at rest.
    await s.loop.stop();
    current = null;
    expect(s.loop.status).toBe("stopped");
    expect(s.ledger.core.halted).toBeNull();
    expect(everything(s)).toBe(1_500n);
    expect(s.ledger.core.claimed).toBe(FEE * 3n * BigInt(settledHands(s)));
  });

  it("claims the fees at stop and never during a hand", async () => {
    const s = (current = setup(three, { config: { handFee: FEE }, sweepEveryRakedHands: 1_000 }));
    await s.loop.start();
    await until(() => settledHands(s) >= 2, "two hands");
    expect(s.ledger.core.sent).not.toContain("claimHandFees"); // nothing claimed while the table plays
    await s.loop.stop();
    current = null;
    const { sent } = s.ledger.core;
    expect(sent.filter((k) => k === "claimHandFees")).toHaveLength(1);
    expect(sent.lastIndexOf("claimHandFees")).toBeGreaterThan(sent.lastIndexOf("settle"));
    expect(s.ledger.core.unclaimed).toBe(0n);
  });

  it("claims at sweep time, between hands", async () => {
    const s = (current = setup(three, { config: { handFee: FEE }, sweepEveryRakedHands: 2 }));
    await s.loop.start();
    await until(() => s.ledger.core.claimed > 0n, "a claim at the sweep");
    const { sent } = s.ledger.core;
    const claim = sent.indexOf("claimHandFees");
    const settles = sent.slice(0, claim).filter((k) => k === "settle").length;
    expect(settles).toBe(2);
    // No hand was open: the claim sits after the second settle and before the next openHand.
    expect(sent.slice(sent.lastIndexOf("settle", claim), claim)).not.toContain("openHand");
    expect(s.ledger.core.halted).toBeNull();
  });

  it("does not deal in a seat that cannot pay the fee and keep a chip", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 500n },
        { seat: 1, stack: 500n },
        { seat: 2, stack: FEE },
      ],
      { config: { handFee: FEE } },
    ));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "a hand");
    expect(s.sink.results()[0]?.seats.map((x) => x.seat)).toEqual([0, 1]);
    // Its chips went back to the lobby balance between hands, and the seat is held (tableLoop.seatHolds.test.ts).
    expect(s.ledger.core.seats.has(2)).toBe(false);
    expect(s.ledger.core.lobby.get(s.players[2]?.address.toLowerCase() as string)).toBe(FEE);
  });

  it("a void refunds the fee: every seat is back at its stack from before the hand", async () => {
    const s = (current = setup(
      [
        { seat: 0, stack: 500n, silentAction: true },
        { seat: 1, stack: 500n, silentAction: true },
      ],
      { config: { handFee: FEE, actTimeout: 1, settleTimeout: 2, seedTimeout: 2 } },
    ));
    await s.loop.start();
    await until(() => s.ledger.core.openHandId !== 0n && s.sink.lastState().hand?.turn !== null && s.sink.lastState().hand?.turn !== undefined, "a hand in Betting");
    const oldId = s.ledger.core.openHandId;
    expect(s.ledger.core.seats.get(0)?.stack).toBeLessThan(500n); // blinds and the fee are in
    s.ledger.hang = true; // the first process is gone

    const second = new TableLoop({
      table: 1,
      chain: s.ledger.fork(),
      sink: s.sink,
      identity: async () => ({ username: "x", country: "US" }),
      handIds: createHandIdGenerator(),
      options: { ...TEST_LOOP_OPTIONS, seedWaitMs: 100 },
    });
    await second.start();
    await until(() => s.ledger.core.voids.some((v) => v.handId === oldId), "the old hand to be voided");
    const voided = s.ledger.core.voids.find((v) => v.handId === oldId);
    expect([...(voided?.stacks.values() ?? [])]).toEqual([500n, 500n]);
    expect(voided?.unclaimed).toBe(0n);
    await second.stop();
    current = null;
  }, 20_000);

  it("fee 0 behaves as before: no fee in the result, no claim", async () => {
    const s = (current = setup(three));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the first hand");
    expect(s.sink.results()[0]?.handFeeTotal).toBe("0");
    await s.loop.stop();
    current = null;
    expect(s.ledger.core.sent).not.toContain("claimHandFees");
    expect(everything(s)).toBe(1_500n);
  });
});
