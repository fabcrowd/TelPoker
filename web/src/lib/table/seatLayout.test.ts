import { describe, expect, it } from "vitest";
import {
  betBox, boardBox, bubbleBox, bubbleOverRevealed, chatDockBox, boxesIntersect, COMPACT_LOG_H, compactLogBox, compactLogRowsHeight, deckBox, fitStage, heroCardsBox, heroNoteBox, insideStage, LAYOUTS, MAX_STAGE_SCALE, MIN_TEXT_FIT, opponentCards,
  isLowPort, LOW_PORT, LOW_PORT_MAX_W, standing, widePort,portraitStage, portraitBand, potBox, potChipsBox, potSplitBox, remainingPotsBox, resultRowPlan, revealedCards, seatPlateBox, tagBox, tagPlace, textFit, WIN_LIFT, type Box, type Layout, type LayoutName,
} from "./layout";

const NAMES: LayoutName[] = ["land", "port", "short"];
const SIZES = ["s", "m", "l"] as const;
const FITS: Record<LayoutName, number[]> = { land: [MIN_TEXT_FIT.land, 0.72, 0.8, 0.889, 0.923, 1, MAX_STAGE_SCALE], port: [MIN_TEXT_FIT.port, 0.782, 0.88, 0.968, 1.1, MAX_STAGE_SCALE], short: [MIN_TEXT_FIT.short, 0.819, 0.878, 0.961, 1.1, MAX_STAGE_SCALE] };
const lifted = (b: Box): Box => ({ ...b, y: b.y - WIN_LIFT, h: b.h + WIN_LIFT });
const side = (L: Layout, k: number) => L.side[k] ?? "c";

interface Part {
  id: string;
  box: Box;
  /** The seat it belongs to: parts of one group may touch (a tag's own seat's cards never share its group). */
  group?: string;
}

/** No two parts share space, and each is inside the stage. */
function expectClear(parts: readonly Part[], L: Layout, where: string): void {
  parts.forEach((a, i) => {
    expect(insideStage(a.box, L), `${where}: ${a.id} inside the stage ${JSON.stringify(a.box)}`).toBe(true);
    for (const b of parts.slice(i + 1)) {
      if (a.group !== undefined && a.group === b.group) continue;
      expect(boxesIntersect(a.box, b.box), `${where}: ${a.id} ${JSON.stringify(a.box)} over ${b.id} ${JSON.stringify(b.box)}`).toBe(false);
    }
  });
}

/** Every case of a stage shape, a text size, a card size and a seated or watching viewer. The low upright oval has one card size. */
function eachCase(run: (L: Layout, name: LayoutName, fit: number, cs: (typeof SIZES)[number], seated: boolean) => void): void {
  for (const name of NAMES) for (const fit of FITS[name]) for (const cs of SIZES) for (const seated of [true, false]) run(standing(LAYOUTS[name], cs, seated), name, fit, cs, seated);
  for (const fit of FITS.port) for (const seated of [true, false]) run(standing(LOW_PORT, "s", seated), "port", fit, "s", seated);
}

/** A seat's cards lie on its own plate's edge (and on the narrow stage on its avatar), so they may touch it but nothing else. */
const seatParts = (L: Layout, k: number, isHero: boolean, fit: number, cards: readonly Box[]): Part[] => [
  { id: `plate ${k}`, box: seatPlateBox(L, L.seats[k]!, isHero, fit), group: `seat ${k}` },
  ...cards.map((box, i) => ({ id: `card ${k}.${i}`, box, group: `seat ${k}` })),
];

describe("while a hand is played", () => {
  it.each(["tel", "bb"] as const)("tags, plates, face-down cards, bets, the deck, the pot, the board, the log and the hero's cards share no space (%s)", (units) => {
    eachCase((L, name, fit, cs, seated) => {
      const land = name === "land";
      const parts: Part[] = [
        { id: "pot", box: potBox(L), group: "pot" },
        ...(land ? [{ id: "pot pile", box: potChipsBox(L), group: "pot" }, { id: "log", box: compactLogBox(L) }, { id: "chat", box: chatDockBox(L) }] : []),
        { id: "pot split", box: potSplitBox(L), group: "pot" },
        { id: "deck", box: deckBox(L, cs) },
        { id: "board", box: boardBox(L, cs) },
        ...(seated ? [{ id: "hero cards", box: heroCardsBox(L, cs), group: "seat 0" }, { id: "hero note", box: heroNoteBox(L, cs, fit) }] : []),
        ...L.bets.map((at, k) => ({ id: `bet ${k}`, box: betBox(L, at, fit, units) })),
        ...L.dealer.map((at, k) => ({ id: `dealer button ${k}`, box: { x: at[0] - 13, y: at[1] - 13, w: 26, h: 26 }, group: `seat ${k}` })),
        ...L.seats.flatMap((at, k) => {
          const isHero = seated && k === 0;
          return [
            ...seatParts(L, k, isHero, fit, isHero ? [] : opponentCards(L, at, side(L, k), cs, fit)),
            { id: `tags ${k}`, box: tagBox(L, at, side(L, k), isHero, { fit, cs, leaving: true, units }) },
          ];
        }),
      ];
      expectClear(parts, L, `${name} fit ${fit} cards ${cs} ${seated ? "seated" : "watching"}`);
    });
  });
});

// A player who left in the middle of the hand keeps their cards on screen, while the bottom place is an ordinary seat again.
it.each(SIZES)("keeps that seat's bet off a departed viewer's cards, and by its own plate (cards %s)", (cs) => {
  for (const oval of [LAYOUTS.port, LOW_PORT]) {
    const size = oval === LOW_PORT ? "s" : cs;
    for (const fit of FITS.port) {
      const L = standing(oval, size, false, true);
      const mine = heroCardsBox(L, size);
      const own = [seatPlateBox(L, L.seats[0]!, false, fit), ...opponentCards(L, L.seats[0]!, side(L, 0), size, fit)];
      const bet = betBox(L, L.bets[0]!, fit, "tel");
      const where = `fit ${fit} cards ${size}`;
      for (const box of [mine, ...own]) expect(boxesIntersect(bet, box), `${where} ${JSON.stringify(bet)} over ${JSON.stringify(box)}`).toBe(false);
      for (const box of own) expect(boxesIntersect(mine, box), `${where} cards over the seat's`).toBe(false);
      const distance = (boxes: readonly Box[]): number => Math.min(...boxes.map((b) => Math.hypot(Math.max(b.x - L.bets[0]![0], 0, L.bets[0]![0] - b.x - b.w), Math.max(b.y - L.bets[0]![1], 0, L.bets[0]![1] - b.y - b.h))));
      const others = [mine, ...L.seats.slice(1).map((at) => seatPlateBox(L, at, false, fit))];
      expect(distance(others), where).toBeGreaterThanOrEqual(1.5 * distance(own));
      expect(insideStage(bet, L), where).toBe(true);
    }
  }
});

// Below the felt a chip or the button reads as nobody's: it lies on the dark floor, far from the seat it belongs to.
it("keeps the bottom seat's bet and dealer button on the felt of a phone on its side", () => {
  const L = LAYOUTS.short;
  const radius = L.table.h / 2;
  const [first, last] = [L.table.l + radius, L.table.l + L.table.w - radius];
  for (const [x, y] of [L.bets[0]!, L.dealer[0]!]) {
    expect(Math.hypot(x - Math.min(last, Math.max(first, x)), y - (L.table.t + radius)), `${x},${y}`).toBeLessThanOrEqual(radius);
  }
});

describe("speech bubbles", () => {
  it("leave the tags, bets, pot, board, corner panels, other seats and the hero's cards free", () => {
    eachCase((L, name, fit, cs, seated) => {
      const land = name === "land";
      L.seats.forEach((_, k) => {
        const isHero = seated && k === 0;
        const bubble = bubbleBox(L, L.seats[k]!, side(L, k), isHero, fit);
        const where = `${name} fit ${fit} cards ${cs} ${seated ? "seated" : "watching"} bubble ${k}`;
        const others: Part[] = [
          { id: "pot", box: potBox(L) },
          { id: "board", box: boardBox(L, cs) },
          ...(land ? [{ id: "log", box: compactLogBox(L) }, { id: "chat", box: chatDockBox(L) }] : []),
          ...(seated ? [{ id: "hero cards", box: heroCardsBox(L, cs) }] : []),
          ...L.bets.map((at, j) => ({ id: `bet ${j}`, box: betBox(L, at, fit, "tel") })),
          ...L.seats.flatMap((at, j) => [
            { id: `tags ${j}`, box: tagBox(L, at, side(L, j), seated && j === 0, { fit, cs, units: "tel" }) },
            ...(j === k ? [] : seatParts(L, j, seated && j === 0, fit, seated && j === 0 ? [] : opponentCards(L, at, side(L, j), cs, fit))),
          ]),
        ];
        expect(insideStage(bubble, L), `${where} inside ${JSON.stringify(bubble)}`).toBe(true);
        for (const o of others) expect(boxesIntersect(bubble, o.box), `${where} ${JSON.stringify(bubble)} over ${o.id} ${JSON.stringify(o.box)}`).toBe(false);
      });
    });
  });
});

it("a bubble over the cards its seat has just shown is found, on the phone's side seats", () => {
  const over = LAYOUTS.port.seats.map((at, k) => bubbleOverRevealed(LAYOUTS.port, at, side(LAYOUTS.port, k), "m", 1));
  expect([1, 2, 4, 5].map((k) => over[k])).toEqual([true, true, true, true]);
  expect([1, 2, 4, 5].map((k) => bubbleOverRevealed(LAYOUTS.land, LAYOUTS.land.seats[k]!, side(LAYOUTS.land, k), "m", 1))).toEqual([false, false, false, false]);
});

describe("when the hand's result shows", () => {
  it("tags (Won, Returned, Leaving), revealed cards with the winning lift, the board, the result box, the pots and the log share no space", () => {
    eachCase((L, name, fit, cs, seated) => {
      const land = name === "land";
      const parts: Part[] = [
        { id: "pot", box: potBox(L) },
        ...(land ? [{ id: "log", box: compactLogBox(L) }, { id: "chat", box: chatDockBox(L) }, { id: "remaining pots", box: remainingPotsBox(L) }] : []),
        { id: "deck", box: deckBox(L, cs) },
        { id: "board", box: lifted(boardBox(L, cs)) },
        { id: "result", box: resultRowPlan(L, 3, cs).box },
        ...(seated ? [{ id: "hero cards", box: heroCardsBox(L, cs), group: "seat 0" }, { id: "hero note", box: heroNoteBox(L, cs, fit) }] : []),
        ...L.seats.flatMap((at, k) => {
          const isHero = seated && k === 0;
          return [
            ...seatParts(L, k, isHero, fit, isHero ? [] : revealedCards(L, at, side(L, k), cs, fit)),
            { id: `tags ${k}`, box: tagBox(L, at, side(L, k), isHero, { fit, cs, kind: "result", revealed: !isHero, leaving: true }) },
          ];
        }),
      ];
      expectClear(parts, L, `${name} fit ${fit} cards ${cs} ${seated ? "seated" : "watching"}`);
    });
  });

  it("keeps a tag at least 6 screen px from the revealed cards of its own seat, down to the smallest scale", () => {
    eachCase((L, name, fit, cs) => {
      L.seats.forEach((at, k) => {
        const tag = tagBox(L, at, side(L, k), false, { fit, cs, kind: "result", revealed: true });
        for (const card of revealedCards(L, at, side(L, k), cs, fit)) {
          const across = Math.max(card.x - (tag.x + tag.w), tag.x - (card.x + card.w));
          const down = Math.max(card.y - (tag.y + tag.h), tag.y - (card.y + card.h));
          expect(Math.max(across, down) * fit, `${name} fit ${fit} cards ${cs} seat ${k}`).toBeGreaterThanOrEqual(6 - 0.001);
        }
      });
    });
  });

  it("finds the overlap of the run of 2026-12-22 when the tag is centred under its plate as before", () => {
    // Spectator at 1280 x 1100 with the drawer open: "Won 0.00285" at seat 1 was 138 px wide, centred, and 4 px over the first card.
    const L = LAYOUTS.land;
    const fit = 940 / 1440;
    const at = L.seats[1]!;
    const tag = tagBox(L, at, "l", false, { fit, cs: "m", kind: "result", revealed: true });
    const [card] = revealedCards(L, at, "l", "m", fit);
    expect(boxesIntersect({ ...tag, x: at[0] - 69, w: 138 }, card)).toBe(true);
    expect(boxesIntersect(tag, card)).toBe(false);
  });

  it("leaves a name readable: revealed cards on the narrow stage end above the name and stay off the board", () => {
    const L = LAYOUTS.port;
    for (const cs of SIZES) for (const k of [1, 2, 4, 5]) for (const card of revealedCards(L, L.seats[k]!, side(L, k), cs, 1)) {
      expect(card.y + card.h).toBeLessThanOrEqual(seatPlateBox(L, L.seats[k]!, false, 1).y + 42);
    }
  });

  it("keeps the 6px clearance between the result box and the hero's lifted cards", () => {
    for (const name of NAMES) for (const cs of SIZES) {
      const L = standing(LAYOUTS[name], cs, true);
      const row = resultRowPlan(L, 2, cs).box;
      expect(heroCardsBox(L, cs).y - (row.y + row.h)).toBeGreaterThanOrEqual(6 - 0.001);
    }
  });
});

describe("text on the stage stays readable", () => {
  it("draws names, stacks and tags at 11px or more on a 390 x 844 and a 360 x 740 phone", () => {
    const TOP_BAR = 102; // Measured from TopBar's rules at 760px and less: 5 + 44 + 4 + 18.85 + 4 + 20 + 5 + 1.
    for (const [w, h] of [[390, 844], [360, 740]] as const) {
      const { s } = fitStage(w, h - TOP_BAR - portraitBand().height, LAYOUTS.port);
      const fit = textFit("port", s);
      for (const font of [Math.max(11, 11.2 / fit), Math.max(13, 12 / fit), Math.max(11, 11.1 / fit)]) expect(font * s).toBeGreaterThanOrEqual(11);
      expect((h - TOP_BAR - portraitBand().height) / h).toBeGreaterThan(0.55);
    }
  });
});

describe("the phone's action area", () => {
  it("holds the player's turn and the waiting player's queue in the same height, at most 190px", () => {
    const { turn, queue, height } = portraitBand();
    expect(height).toBe(166);
    expect(turn).toBeLessThanOrEqual(height);
    expect(queue).toBeLessThanOrEqual(height);
    expect(height).toBeLessThanOrEqual(170);
  });
});

describe("the upright phone's table", () => {
  const L = LAYOUTS.port;
  const TOP_BAR = 102;
  const RAIL = 22;
  const felt = { x: L.table.l + RAIL, y: L.table.t + RAIL, w: L.table.w - 2 * RAIL, h: L.table.h - 2 * RAIL };
  /** Inside the stadium-shaped felt: within the radius of the straight middle line of the oval. */
  const onFelt = (x: number, y: number): boolean => {
    const r = felt.w / 2;
    const cy = Math.min(felt.y + felt.h - r, Math.max(felt.y + r, y));
    return Math.hypot(x - (felt.x + r), y - cy) <= r;
  };

  it("is a tall oval that takes the full width, with small cards by default", () => {
    expect([L.w, L.h]).toEqual([390, 580]);
    expect(felt.w).toBeGreaterThanOrEqual(0.86 * L.w);
    const { s } = fitStage(390, 844 - TOP_BAR - portraitBand().height, L);
    expect((felt.h * s) / 844).toBeGreaterThanOrEqual(0.55);
    // Five board cards of 45 px and four 6 px gaps; the hero's card is 59 px of the stage.
    expect(boardBox(L, "m").w).toBe(5 * 45 + 4 * 6);
    // The rank is 0.46 of a card's width (.tp-card .rk).
    expect(0.46 * 45 * s).toBeGreaterThanOrEqual(16);
    expect(0.46 * 59 * s).toBeGreaterThanOrEqual(20);
  });

  it.each(SIZES)("stands the viewer's bet between the board and their cards, and a watcher's over the plate (cards %s)", (cs) => {
    for (const base of [L, LOW_PORT]) {
      const size = base === LOW_PORT ? "s" : cs;
      const seated = standing(base, size, true);
      const bet = betBox(seated, seated.bets[0]!, 1);
      expect(bet.y + bet.h).toBeLessThanOrEqual(heroCardsBox(seated, size).y);
      expect(bet.y).toBeGreaterThanOrEqual(boardBox(seated, size).y + boardBox(seated, size).h);
      const cards = heroCardsBox(seated, size);
      expect(cards.y + cards.h).toBeLessThanOrEqual(seatPlateBox(seated, seated.seats[0]!, true, 1).y);
      const watching = standing(base, size, false);
      const low = betBox(watching, watching.bets[0]!, 1);
      const plate = seatPlateBox(watching, watching.seats[0]!, false, 1);
      expect(plate.y - (low.y + low.h)).toBeGreaterThanOrEqual(0);
      expect(plate.y - (low.y + low.h)).toBeLessThanOrEqual(20);
    }
    expect(standing(LAYOUTS.land, cs, true)).toBe(LAYOUTS.land);
    expect(standing(LAYOUTS.short, cs, false)).toBe(LAYOUTS.short);
  });

  it.each([[360, 640], [390, 844], [430, 932]] as const)("keeps the seats apart and the hero's cards inside the oval at %i x %i", (w, h) => {
    const fit = textFit("port", fitStage(w, h - TOP_BAR - portraitBand().height, L).s);
    const plates = L.seats.map((at, k) => seatPlateBox(L, at, k === 0, fit));
    plates.forEach((a, i) => plates.slice(i + 1).forEach((b, j) => expect(boxesIntersect(a, b), `seat ${i} over seat ${i + 1 + j}`).toBe(false)));
    for (const cs of SIZES) {
      const cards = heroCardsBox(standing(L, cs, true), cs);
      for (const [x, y] of [[cards.x, cards.y], [cards.x + cards.w, cards.y], [cards.x, cards.y + cards.h], [cards.x + cards.w, cards.y + cards.h]] as const) {
        expect(onFelt(x, y), `hero cards ${cs} corner ${x},${y}`).toBe(true);
      }
    }
  });
});

describe("the upright phone's low oval", () => {
  // The room under a 75 px top chrome and over the 188 px control block.
  const room = (screen: number) => screen - 75 - portraitBand().height;

  it("is drawn only where the tall one's text would be too small", () => {
    expect(portraitStage(390, room(844))).toBe(LAYOUTS.port);
    expect(isLowPort(portraitStage(390, room(664)))).toBe(true);
    expect(isLowPort(portraitStage(360, room(640)))).toBe(true);
    expect([LOW_PORT.w, LOW_PORT.h]).toEqual([390, 530]);
  });

  it("takes the width a low room leaves at its sides, with every seat, bet and button still on the stage", () => {
    expect(portraitStage(390, room(664)).w).toBeGreaterThan(LOW_PORT.w);
    expect(portraitStage(320, room(568)).w).toBeLessThanOrEqual(LOW_PORT_MAX_W);
    expect(widePort(LOW_PORT.w)).toBe(LOW_PORT);
    for (const width of [450, LOW_PORT_MAX_W]) {
      const L = widePort(width);
      expect([L.w, L.h]).toEqual([width, LOW_PORT.h]);
      // The oval keeps the tall one's shape, whatever the room, in the middle of the stage.
      expect(L.table.h / L.table.w).toBeCloseTo(LAYOUTS.port.table.h / LAYOUTS.port.table.w, 2);
      expect(L.table.l + L.table.w / 2).toBeCloseTo(width / 2, 5);
      for (const points of [L.seats, L.bets, L.dealer]) for (const [x, y] of points) expect(insideStage({ x, y, w: 0, h: 0 }, L)).toBe(true);
      // Mirror images stay mirror images.
      for (const [left, right] of [[1, 5], [2, 4]] as const) expect(L.seats[left]![0] + L.seats[right]![0]).toBeCloseTo(width, 5);
    }
  });

  // How large the text is drawn is measured in the browser (e2e/table-phone.spec.ts); here, that each rule uses the stage's real scale.
  it("sizes the plate, tag, bet and pot text from the stage's real scale, which has no floor", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("src/app/table/lamplight.css", "utf8");
    const rules = css.split("\n").filter((line) => /^\.tp-stage\.portrait[^{]*(\.name|\.stack|\.t-small|\.tp-act|\.amt|\.label|\.total)\s*\{[^}]*font-size/.test(line));
    expect(rules.length).toBeGreaterThanOrEqual(8);
    for (const rule of rules) expect(rule).toMatch(/calc\(11\.[12]px \/ var\(--read,/);
  });
});

describe("where a tag hangs", () => {
  it("puts the viewer's own tag beside the plate and the others under or over theirs", () => {
    expect(tagPlace(LAYOUTS.land, [720, 640], "c", true)).toBe("beside");
    expect(tagPlace(LAYOUTS.land, [720, 640], "c", false)).toBe("above");
    expect(tagPlace(LAYOUTS.land, [158, 446], "l", false)).toBe("below");
  });
});

describe("the This hand panel", () => {
  it("holds three actions and a street divider without cutting a line", () => {
    expect(compactLogRowsHeight(3, 1)).toBeLessThanOrEqual(COMPACT_LOG_H);
  });
});
