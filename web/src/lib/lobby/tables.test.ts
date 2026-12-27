import { describe, expect, it } from "vitest";
import { lobbyTable, TEL } from "./fixtures";
import { avgPotText, botSeatsToTake, feltTel, filterTables, hasFreeSeat, hasLivePlayers, hasSeatFor, heldSeatNeedsChips, isOpen, livePlayersFirst, mySeat, quickSeat, seatSpot, seatsTaken, shortTel, stackAtTables, stakeTier, summary } from "./tables";

describe("stakeTier", () => {
  const at = (id: number, bigBlind: bigint) => lobbyTable(id, 0, { bigBlind: bigBlind.toString() });
  const listed = [at(1, TEL), at(2, 5n * TEL), at(3, 10n * TEL), at(4, 20n * TEL), at(5, TEL)];

  it("ranks the distinct big blinds: lowest, highest, and anything between", () => {
    expect(listed.map((t) => stakeTier(listed, t))).toEqual([1, 2, 2, 3, 1]);
    expect(stakeTier([listed[0]!, listed[2]!], listed[2]!)).toBe(3);
  });

  it("says nothing when every table has the same big blind", () => {
    expect(stakeTier([at(1, TEL), at(2, TEL)], at(1, TEL))).toBeNull();
  });
});

const full = lobbyTable(1, 6);
const free = lobbyTable(2, 2);
const halted = lobbyTable(3, 1, { status: "halted" });

describe("lobby tables", () => {
  it("counts only open tables and every seated player", () => {
    expect(summary([full, free, halted])).toBe("2 tables open · 9 players seated");
    expect(summary([lobbyTable(1, 1)])).toBe("1 table open · 1 player seated");
  });

  it("counts house bots apart from players", () => {
    const withBots = (id: number, people: number, bots: number) => {
      const table = lobbyTable(id, people + bots);
      return { ...table, seats: table.seats.map((s) => ({ ...s, bot: s.seat >= people })) };
    };
    expect(summary([withBots(1, 1, 2), withBots(2, 0, 0)])).toBe("2 tables open · 1 player seated · 2 house bots");
    expect(summary([withBots(1, 0, 3)])).toBe("1 table open · 0 players seated · 3 house bots");
    expect(summary([withBots(1, 2, 1)])).toBe("1 table open · 2 players seated · 1 house bot");
  });

  it("counts a held seat as taken", () => {
    const table = lobbyTable(1, 1, { maxSeats: 2, held: [{ seat: 1, username: "zoe" }] });
    expect(seatsTaken(table)).toBe(2);
    expect(hasFreeSeat(table)).toBe(false);
    expect(quickSeat([table], null)).toBeNull();
    expect(quickSeat([table, free], null)?.id).toBe(2);
  });

  it("treats the viewer's own held seat as their seat", () => {
    const table = lobbyTable(1, 1, { held: [{ seat: 1, username: "zoe" }] });
    expect(hasSeatFor(table, "zoe")).toBe(true);
    expect(hasSeatFor(table, "alice")).toBe(true);
    expect(hasSeatFor(table, "bob")).toBe(false);
    expect(hasSeatFor(table, null)).toBe(false);
    expect(hasSeatFor(lobbyTable(1, 0, { held: [{ seat: 0, username: null }] }), null)).toBe(false);
    expect(quickSeat([table], "zoe")).toBeNull();
    expect(quickSeat([table], "bob")?.id).toBe(1);
  });

  it("reads a list without `held` as before", () => {
    const table = lobbyTable(1, 1, { maxSeats: 2 });
    expect(seatsTaken(table)).toBe(1);
    expect(hasFreeSeat(table)).toBe(true);
    expect(quickSeat([table], "zoe")?.id).toBe(1);
  });

  it("offers a bot's seat at a table that is full only through a held seat", () => {
    const table = lobbyTable(1, 1, { maxSeats: 2, claims: [], held: [{ seat: 1, username: null }] });
    expect(botSeatsToTake({ ...table, seats: [{ ...table.seats[0]!, bot: true }] })).toBe(1);
  });

  it("puts tables with a person seated, or a seat held for one, ahead of empty tables and tables of bots alone", () => {
    const empty = lobbyTable(1, 0);
    const botsOnly = lobbyTable(2, 0, { houseBots: 2, seats: [{ seat: 0, username: "bot_ada", country: "US", stack: TEL.toString(), bot: true }] });
    const live = lobbyTable(3, 1);
    const held = lobbyTable(4, 0, { held: [{ seat: 0, username: "zoe" }] });
    expect([empty, botsOnly, live, held].map(hasLivePlayers)).toEqual([false, false, true, true]);
    expect(livePlayersFirst([empty, live, botsOnly, held]).map((t) => t.id)).toEqual([3, 4, 1, 2]);
  });

  it("has a free seat only at an open table that is not full", () => {
    expect([full, free, halted].map(hasFreeSeat)).toEqual([false, true, false]);
    expect(isOpen(lobbyTable(1, 0, { status: "stopped" }))).toBe(false);
    expect(isOpen(lobbyTable(1, 0, { status: "idle" }))).toBe(true);
  });

  it("filters by name and by free seats over many tables", () => {
    const many = Array.from({ length: 12 }, (_, i) => lobbyTable(i + 1, i % 2 === 0 ? 6 : 3));
    expect(filterTables(many, { hideFull: true, search: "" }).map((t) => t.id)).toEqual([2, 4, 6, 8, 10, 12]);
    expect(filterTables(many, { hideFull: false, search: " TABLE 1" }).map((t) => t.id)).toEqual([1, 10, 11, 12]);
    expect(filterTables(many, { hideFull: true, search: "table 1" }).map((t) => t.id)).toEqual([10, 12]);
    expect(filterTables(many, { hideFull: false, search: "x" })).toEqual([]);
  });

  it("filters by the kind of table, together with the other filters", () => {
    const tables = [lobbyTable(1, 6, { botsMax: 0 }), lobbyTable(2, 2, { botsMax: 5 }), lobbyTable(3, 6, { houseBots: 2 }), lobbyTable(4, 2)];
    const ids = (kind: "all" | "bots" | "people", hideFull = false) => filterTables(tables, { hideFull, search: "", kind }).map((t) => t.id);
    expect(ids("all")).toEqual([1, 2, 3, 4]);
    expect(ids("bots")).toEqual([2, 3]);
    expect(ids("people")).toEqual([1, 4]);
    expect(ids("bots", true)).toEqual([2]);
  });

  it("keeps a full table the viewer has a seat at when full tables are hidden", () => {
    const mine = lobbyTable(1, 1, { maxSeats: 2, held: [{ seat: 1, username: "zoe" }] });
    const hide = { hideFull: true, search: "" };
    expect(filterTables([mine], hide, "zoe").map((t) => t.id)).toEqual([1]);
    expect(filterTables([full], hide, "alice").map((t) => t.id)).toEqual([1]);
    expect(filterTables([mine], hide, "bob")).toEqual([]);
    expect(filterTables([mine], hide)).toEqual([]);
    expect(filterTables([mine], { hideFull: true, search: "x" }, "zoe")).toEqual([]);
  });

  it("quick seat takes the first table with a free seat where the player does not sit yet", () => {
    expect(quickSeat([full, free, lobbyTable(4, 0)], null)?.id).toBe(2);
    expect(quickSeat([full, free, lobbyTable(4, 0)], "alice")?.id).toBe(4);
    expect(quickSeat([full, halted], null)).toBeNull();
  });

  it("offers a quick seat only where the player can buy in, once that is known", () => {
    const dear = lobbyTable(1, 0, { minBuyIn: (4n * TEL).toString() });
    const cheap = lobbyTable(2, 0, { minBuyIn: TEL.toString() });
    expect(quickSeat([dear, cheap], null, null)?.id).toBe(1);
    expect(quickSeat([dear, cheap], null, 4n * TEL)?.id).toBe(1);
    expect(quickSeat([dear, cheap], null, 4n * TEL - 1n)?.id).toBe(2);
    expect(quickSeat([dear, cheap], null, TEL - 1n)).toBeNull();
  });

  it("leads a lone visitor to a table where a hand can start: people first, then bots", () => {
    // The hosted tables: 1 dear without bots, 2 and 3 with bots, 4 cheap without.
    const empty = [lobbyTable(1, 0), lobbyTable(2, 0, { houseBots: 2 }), lobbyTable(3, 0, { houseBots: 1 }), lobbyTable(4, 0)];
    expect(quickSeat(empty, null)?.id).toBe(2);
    expect(quickSeat([...empty.slice(0, 3), lobbyTable(4, 1)], null)?.id).toBe(4);
    expect(quickSeat([empty[0]!, empty[3]!], null)?.id).toBe(1);
  });

  it("says when a seat held for the player costs more than they have", () => {
    const held = lobbyTable(1, 0, { minBuyIn: (4n * TEL).toString(), held: [{ seat: 0, username: "zoe" }] });
    expect(heldSeatNeedsChips([free, held], "zoe", 4n * TEL - 1n)).toBe(true);
    expect(heldSeatNeedsChips([held], "zoe", 4n * TEL)).toBe(false);
    expect(heldSeatNeedsChips([held], "zoe", null)).toBe(false);
    expect(heldSeatNeedsChips([lobbyTable(1, 0, { minBuyIn: (4n * TEL).toString() })], "zoe", 0n)).toBe(false);
    expect(heldSeatNeedsChips([held], "bob", 0n)).toBe(false);
    expect(heldSeatNeedsChips([lobbyTable(1, 0, { held: [{ seat: 0, username: null }] })], null, 0n)).toBe(false);
  });

  it("finds the player's seat and adds up the stacks", () => {
    expect(mySeat(free, "bob")?.seat).toBe(1);
    expect(mySeat(free, null)).toBeNull();
    expect(stackAtTables([full, free], "bob")).toBe(200n * TEL);
    expect(stackAtTables([full], "zoe")).toBe(0n);
  });
});

describe("lobby amounts", () => {
  it("drops zeros nobody needs and never rounds a stake", () => {
    expect(shortTel((TEL / 2000n).toString())).toBe("0.0005");
    expect(shortTel((TEL / 10n).toString())).toBe("0.1");
    expect(shortTel((10_000n * TEL).toString())).toBe("10,000");
  });

  it("cuts a long stack on the felt instead of rounding it up", () => {
    expect(feltTel("99999999999999999")).toBe("0.09999");
    expect(feltTel((1_200n * TEL).toString())).toBe("1,200");
    expect(feltTel("0")).toBe("0");
  });

  it("shows a dash until there is an average pot", () => {
    expect(avgPotText(lobbyTable(1, 0).stats)).toBe("–");
    expect(avgPotText({ handsSettled: 20, handsPerHour: 12, avgPotBb: 14.26 })).toBe("14.3 BB");
  });
});

describe("seat spots", () => {
  it("puts seat 0 at the bottom centre and keeps every seat inside the felt box", () => {
    expect(seatSpot(0, 6)).toEqual({ left: 50, top: 87 });
    for (let n = 2; n <= 9; n++) {
      for (let i = 0; i < n; i++) {
        const { left, top } = seatSpot(i, n);
        expect(left).toBeGreaterThanOrEqual(12);
        expect(left).toBeLessThanOrEqual(88);
        expect(top).toBeGreaterThanOrEqual(12);
        expect(top).toBeLessThanOrEqual(88);
      }
    }
  });

  it("goes clockwise: the next seat is on the left", () => {
    expect(seatSpot(1, 6).left).toBeLessThan(50);
    expect(seatSpot(5, 6).left).toBeGreaterThan(50);
  });
});
