import type { HandResultView } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it } from "vitest";
import { setup, shover, until, type Scenario } from "./harness";

let current: Scenario | null = null;
afterEach(async () => {
  if (current !== null) await current.loop.stop();
  current = null;
});

/** Per seat: payout minus its pot awards, which is the uncalled part and so is zero or the whole `uncalled`. */
function outsidePots(r: HandResultView): Map<number, bigint> {
  const won = new Map<number, bigint>();
  for (const pot of r.pots ?? []) {
    expect(pot.winners.reduce((a, w) => a + BigInt(w.amount), 0n)).toBe(BigInt(pot.amount));
    for (const w of pot.winners) won.set(w.seat, (won.get(w.seat) ?? 0n) + BigInt(w.amount));
  }
  return new Map(r.seats.map((s) => [s.seat, BigInt(s.payout) - (won.get(s.seat) ?? 0n)]));
}

describe("hand result pots", () => {
  it("splits an all-in with a side pot into main and side pot, with the uncalled chips outside both", async () => {
    const s = (current = setup([
      { seat: 0, stack: 100n, strategy: shover },
      { seat: 1, stack: 300n, strategy: shover },
      { seat: 2, stack: 1_000n, strategy: shover },
    ]));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the all-in hand");
    const r = s.sink.results()[0] as HandResultView;
    expect(r.pots).toHaveLength(2);
    expect(BigInt(r.uncalled)).toBe(700n);
    const outside = outsidePots(r);
    expect([...outside.values()].reduce((a, b) => a + b, 0n)).toBe(BigInt(r.uncalled));
    expect(outside.get(2)).toBe(700n);
    const potTotal = (r.pots ?? []).reduce((a, p) => a + BigInt(p.amount), 0n);
    expect(potTotal + BigInt(r.rake) + BigInt(r.uncalled)).toBe(1_400n);
  });

  it("gives a hand won by folding a single pot", async () => {
    const s = (current = setup([
      { seat: 0, stack: 500n },
      { seat: 1, stack: 500n, strategy: () => ({ action: 0, amount: 0n }) },
    ]));
    await s.loop.start();
    await until(() => s.sink.results().length >= 1, "the first hand");
    const r = s.sink.results()[0] as HandResultView;
    expect(r.pots).toHaveLength(1);
    expect(r.pots?.[0]?.winners).toHaveLength(1);
  });
});
