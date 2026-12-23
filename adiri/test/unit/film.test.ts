import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { drawerNeedsOpening } from "../../src/table/browser/drawer.js";
import { weiFromPage } from "../../src/table/browser/snapshot.js";
import { HAND_GAP_SECONDS } from "../../src/table/browser/env.js";
import { burstLength, detectMoments, filmDir, frameName, MAX_FRAMES, withinFirstHands } from "../../src/table/browser/film.js";
import { parsePlayArgs } from "../../src/table/browser/playOptions.js";
import type { CardSnap, PageSnap } from "../../src/table/browser/snapshot.js";

function snap(over: Partial<PageSnap> = {}): PageSnap {
  return {
    state: "ready", hand: "200", pot: "0.02", potWei: null, turnSeat: null, turnText: null, tableStatus: "running", halted: false, notice: null,
    bar: { fold: false, check: false, call: false, raise: false, raiseHint: null, callText: null, pending: false, disabled: false },
    preActions: false, preQueued: false, logOpen: false, receiptChip: false, compactLog: false, toCall: false, heroTurn: false, cashierLabel: null, keyPrompt: null, keyPromptVisible: false, sitting: false, actError: null, ownHoleCheck: null,
    commitmentOk: false, commitmentWarning: false, seats: [], cards: [], resultHand: null, resultPayouts: [], verifyOk: null, walletText: null,
    lobbyText: null, txStatuses: [], sitPanel: false, bodyText: "", ...over,
  };
}
const cards = (area: CardSnap["area"], n: number): CardSnap[] => Array.from({ length: n }, (_, i) => ({ value: i, area, revealedHand: null, seat: null }));
const TABLE = "http://localhost:3100/table/1";

describe("film: moments from consecutive snapshots", () => {
  it("sees the hole cards when two own cards appear", () => {
    expect(detectMoments(snap(), snap({ cards: cards("own", 2) }), TABLE).bursts).toEqual(["hole"]);
    expect(detectMoments(snap({ cards: cards("own", 2) }), snap({ cards: cards("own", 2) }), TABLE).bursts).toEqual([]);
  });

  it("sees each new street once", () => {
    expect(detectMoments(snap(), snap({ cards: cards("board", 3) }), TABLE).bursts).toEqual(["flop"]);
    expect(detectMoments(snap({ cards: cards("board", 3) }), snap({ cards: cards("board", 4) }), TABLE).bursts).toEqual(["turn"]);
    expect(detectMoments(snap({ cards: cards("board", 4) }), snap({ cards: cards("board", 5) }), TABLE).bursts).toEqual(["river"]);
    expect(detectMoments(snap({ cards: cards("board", 5) }), snap({ cards: cards("board", 5) }), TABLE).bursts).toEqual([]);
  });

  it("reports every street an all-in run-out jumps over", () => {
    expect(detectMoments(snap(), snap({ cards: cards("board", 5) }), TABLE).bursts).toEqual(["flop", "turn", "river"]);
  });

  it("sees a result only when it changes, not one already on the page at the start", () => {
    expect(detectMoments(snap({ resultHand: "100" }), snap({ resultHand: "200" }), TABLE).bursts).toEqual(["result"]);
    expect(detectMoments(snap({ resultHand: "200" }), snap({ resultHand: "200" }), TABLE).bursts).toEqual([]);
    expect(detectMoments(null, snap({ resultHand: "100" }), TABLE).bursts).toEqual([]);
  });

  it("lists the one-time states that are true now", () => {
    const s = snap({
      keyPrompt: "first-time", keyPromptVisible: true, sitting: true, preQueued: true, logOpen: true, cards: cards("revealed", 2),
      cashierLabel: "Confirm in your wallet |  | ",
    });
    expect(detectMoments(null, s, "http://localhost:3100/welcome?next=%2Ftable%2F1").states).toEqual([
      "key-prompt", "username-step", "sitting", "cashier-confirm", "pre-queued", "hand-log", "revealed-hand",
    ]);
    expect(detectMoments(null, snap({ cashierLabel: " | Waiting for the chain | " }), TABLE).states).toEqual(["cashier-wait"]);
    expect(detectMoments(null, snap({ cashierLabel: "Add TEL |  | " }), TABLE).states).toEqual([]);
    expect(detectMoments(null, snap(), TABLE).states).toEqual([]);
  });

  it("does not film the key prompt while the open cashier hides it", () => {
    expect(detectMoments(null, snap({ keyPrompt: "first-time", keyPromptVisible: false }), TABLE).states).toEqual([]);
  });
});

describe("film: round 2 states, the held result and the frame cap", () => {
  it("films the receipt chip, the compact log, the odds band (first to-call) and the hero's turn once seen", () => {
    expect(detectMoments(null, snap({ receiptChip: true }), TABLE).states).toEqual(["receipt-chip"]);
    expect(detectMoments(null, snap({ compactLog: true }), TABLE).states).toEqual(["compact-log"]);
    expect(detectMoments(null, snap({ toCall: true }), TABLE).states).toEqual(["your-hand"]);
    expect(detectMoments(null, snap({ heroTurn: true }), TABLE).states).toEqual(["hero-turn"]);
  });

  it("keeps filming the result for the whole hold, 8 s, and the other bursts 6 s", () => {
    expect(burstLength("result")).toBe(8_000);
    for (const m of ["hole", "flop", "turn", "river", "action"]) expect(burstLength(m)).toBe(6_000);
  });

  it("caps a session at 700 frames", () => {
    expect(MAX_FRAMES).toBe(700);
  });
});

describe("hand gap", () => {
  it("is positive for both modes, because the server refuses 0", () => {
    expect(HAND_GAP_SECONDS.play).toBe(4);
    expect(HAND_GAP_SECONDS.scripted).toBe(1);
    expect(Math.min(HAND_GAP_SECONDS.play, HAND_GAP_SECONDS.scripted)).toBeGreaterThan(0);
  });
});

describe("film: only the first hands get bursts", () => {
  it("allows the first three hands seen and nothing else", () => {
    const order = ["10", "20", "30", "40"];
    expect(withinFirstHands("10", order)).toBe(true);
    expect(withinFirstHands("30", order)).toBe(true);
    expect(withinFirstHands("40", order)).toBe(false);
    expect(withinFirstHands("99", order)).toBe(false);
    expect(withinFirstHands(null, order)).toBe(false);
    expect(withinFirstHands("none", ["none"])).toBe(false);
  });
});

describe("film: file names and folder", () => {
  it("pads the counter and names the page and the moment", () => {
    expect(frameName(42, "player0", "flop")).toBe("0042-player0-flop.jpg");
    expect(frameName(7, "spectator", "cashier-confirm")).toBe("0007-spectator-cashier-confirm.jpg");
    expect(frameName(12345, "player0", "river")).toBe("12345-player0-river.jpg");
  });

  it("keeps the name safe for any file system", () => {
    expect(frameName(1, "Player 0", "Sitting down...")).toBe("0001-player-0-sitting-down.jpg");
    expect(frameName(1, "player0", "///")).toBe("0001-player0-frame.jpg");
  });

  it("puts a session's frames under results/<mode>/film/<id>", () => {
    expect(filmDir("fork", "run-1", "root")).toBe(join("root", "fork", "film", "run-1"));
  });
});

describe("drawer: when it must be opened", () => {
  it("opens only on an explicit aria-expanded of false", () => {
    expect(drawerNeedsOpening("false")).toBe(true);
    expect(drawerNeedsOpening("true")).toBe(false);
    expect(drawerNeedsOpening(null)).toBe(false);
  });
});

describe("page amounts: the empty pot", () => {
  it("reads 0.00 with data-wei 0 as zero wei, never by comparing the text", () => {
    expect(weiFromPage("0")).toBe(0n);
  });
});

describe("film: the command line", () => {
  it("is off unless --film is given", () => {
    expect(parsePlayArgs([]).film).toBe(false);
    expect(parsePlayArgs(["--film"]).film).toBe(true);
    expect(parsePlayArgs(["real", "--film", "--headed"]).film).toBe(true);
  });
});
