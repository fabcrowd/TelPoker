import { describe, expect, it } from "vitest";
import { chipsFor } from "./chips";
import { insideStage, LAYOUTS, MIN_TEXT_FIT, seatPlateBox, seatSlots, slotOf } from "./layout";

describe("seat slots", () => {
  it("uses the tuned canvas positions for six seats", () => {
    expect(seatSlots(LAYOUTS.land, 6).seats[0]).toEqual([720, 640]);
    expect(seatSlots(LAYOUTS.port, 6).seats[3]).toEqual([195, 46]);
  });

  it("puts the first seat at the bottom centre for any other count and runs clockwise", () => {
    for (const count of [2, 3, 5, 9]) {
      const slots = seatSlots(LAYOUTS.land, count);
      expect(slots.seats).toHaveLength(count);
      expect(slots.bets).toHaveLength(count);
      expect(slots.seats[0]?.[0]).toBe(720);
      expect(slots.seats[0]?.[1]).toBe(Math.max(...slots.seats.map((p) => p[1]))); // the bottom of the screen
    }
    const nine = seatSlots(LAYOUTS.land, 9);
    expect(nine.seats[1]?.[0]).toBeLessThan(720); // clockwise from the bottom goes left first
  });

  // On a phone the ellipse put both heads-up seats off the stage, and with them a bot's "Take this seat" button.
  it("seats two players at the bottom and the top, both on the felt", () => {
    for (const name of ["land", "port"] as const) {
      const layout = LAYOUTS[name];
      const slots = seatSlots(layout, 2);
      expect(slots.seats).toEqual([layout.seats[0], layout.seats[3]]);
      expect(slots.side).toEqual(["c", "t"]);
      for (const at of slots.seats) expect(insideStage(seatPlateBox(layout, at, false, MIN_TEXT_FIT[name]), layout)).toBe(true);
    }
  });

  it("rotates so the viewer is always slot zero", () => {
    expect(slotOf(4, 4, 6)).toBe(0);
    expect(slotOf(5, 4, 6)).toBe(1);
    expect(slotOf(3, 4, 6)).toBe(5);
    expect(slotOf(2, null, 6)).toBe(2);
  });
});

describe("chipsFor", () => {
  const bb = 2n * 10n ** 15n;
  it("draws at most five chips, largest first, from hundredths of a big blind", () => {
    expect(chipsFor(bb, bb)).toEqual([100]);
    expect(chipsFor(bb * 3n + bb / 4n, bb)).toEqual([100, 100, 100, 25]);
    expect(chipsFor(bb * 1000n, bb)).toEqual([5000, 5000, 5000, 5000, 5000]);
  });
  it("shows one chip for a tiny or zero amount", () => {
    expect(chipsFor(1n, bb)).toEqual([1]);
    expect(chipsFor(0n, 0n)).toEqual([1]);
  });
});
