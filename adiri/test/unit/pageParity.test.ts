import type { HandResultView } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { resultFromFrame } from "../../src/table/browser/launch.js";
import { onTablePage, onWelcomePage, signInOutcome } from "../../src/table/browser/onboard.js";
import { potsProblems, type ChainSettlement } from "../../src/table/browser/potsCheck.js";
import { privacyViolations, receivedResultsOf } from "../../src/table/browser/privacy.js";
import { potWeiOf, stackWeiOf, weiFromPage, type CardSnap, type PageSnap, type SeatSnap } from "../../src/table/browser/snapshot.js";
import { buyInProblem, feeTextProblems, handStackProblems, isDealtIn, stackParityProblems } from "../../src/table/browser/feeRules.js";

function snap(over: Partial<PageSnap> = {}): PageSnap {
  return {
    state: "ready", hand: "200", pot: "0.02", potWei: null, turnSeat: null, turnText: null, tableStatus: "running", halted: false, notice: null,
    bar: { fold: false, check: false, call: false, raise: false, raiseHint: null, callText: null, pending: false, disabled: false },
    preActions: false, preQueued: false, logOpen: false, receiptChip: false, compactLog: false, toCall: false, heroTurn: false, cashierLabel: null, keyPrompt: null, keyPromptVisible: false, sitting: false, actError: null, ownHoleCheck: null, commitmentOk: false, commitmentWarning: false,
    seats: [], cards: [], resultHand: "100", resultPayouts: [], verifyOk: null, walletText: null, lobbyText: null, txStatuses: [], sitPanel: false, bodyText: "",
    ...over,
  };
}

const card = (area: CardSnap["area"], revealedHand: string | null = null, value = 1, seat: number | null = null): CardSnap => ({ value, area, revealedHand, seat });

describe("page amounts: data-wei only, never the visible text", () => {
  it("reads the exact confirmed wei", () => {
    expect(weiFromPage("123456789012345678")).toBe(123456789012345678n);
  });
  it("is null without the attribute, or when it is not a plain decimal", () => {
    expect(weiFromPage(null)).toBeNull();
    expect(weiFromPage("1e18")).toBeNull();
  });
  it("never takes a stack or a pot from the text, which counts toward the payout while a finished hand is held", () => {
    const seat = { stackWei: null, stackText: "0.05 TEL" } as SeatSnap;
    expect(stackWeiOf(seat)).toBeNull();
    expect(stackWeiOf({ ...seat, stackWei: "20000000000000000" })).toBe(20000000000000000n);
    expect(potWeiOf(snap({ pot: "0.02", potWei: null }))).toBeNull();
  });
});

describe("privacy: revealed hands at seats", () => {
  it("allows a revealed card of a hand whose result the page already received", () => {
    const s = snap({ hand: "200", resultHand: "100", cards: [card("revealed", "100"), card("revealed", "100", 2), card("board")] });
    expect(privacyViolations("player0", s, false)).toEqual([]);
  });

  it("allows it for a hand named in the received results, not only the panel's", () => {
    const s = snap({ hand: "300", resultHand: "200", cards: [card("revealed", "100")] });
    expect(privacyViolations("player0", s, false)).not.toEqual([]);
    expect(privacyViolations("player0", s, false, receivedResultsOf(s, [{ handId: "100" }]))).toEqual([]);
  });

  it("fails a revealed card of the hand in play, even when a result for it is listed", () => {
    const s = snap({ hand: "200", resultHand: "100", cards: [card("revealed", "200")] });
    expect(privacyViolations("player0", s, false, new Set(["100", "200"])).join("\n")).toMatch(/hand 200 is shown while that hand is still running/);
  });

  it("allows the tabled hands of an all-in before its settle, and only with the whole board, an all-in and no turn", () => {
    const board = [1, 2, 3, 4, 5].map((v) => card("board", null, v));
    const seat = (n: number, over: Partial<SeatSnap> = {}): SeatSnap => ({ n, mine: false, folded: false, allIn: true, ...over }) as SeatSnap;
    const hands = [card("revealed", "200", 9, 0), card("revealed", "200", 10, 1)];
    const tabled = snap({ hand: "200", turnSeat: "", seats: [seat(0), seat(1, { allIn: false })], cards: [...board, ...hands] });
    expect(privacyViolations("player0", tabled, false, new Set(), "200")).toEqual([]);
    const wrongs: Partial<PageSnap>[] = [
      { turnSeat: "1" },
      { seats: [] },
      { cards: [...board.slice(1), ...hands] },
      { cards: [...board, card("revealed", "199", 9, 0)] },
      { seats: [seat(0), seat(1, { folded: true })] },
      { seats: [seat(0, { allIn: false }), seat(1, { allIn: false })] },
    ];
    for (const wrong of wrongs) {
      expect(privacyViolations("player0", { ...tabled, ...wrong }, false, new Set(), "200"), JSON.stringify(wrong)).not.toEqual([]);
    }
  });

  it("fails a revealed card of a hand with no received result", () => {
    const s = snap({ hand: "200", resultHand: null, cards: [card("revealed", "150")] });
    expect(privacyViolations("player0", s, false).join("\n")).toMatch(/has not received that hand's result/);
  });

  it("fails a seat card with no revealed-hand id", () => {
    const s = snap({ cards: [card("revealed", null)] });
    expect(privacyViolations("player0", s, false).join("\n")).toMatch(/without a revealed-hand id/);
  });

  it("still fails any card outside the allowed places, with or without a hand id", () => {
    expect(privacyViolations("player0", snap({ cards: [card("other")] }), false).join("\n")).toMatch(/1 card\(s\) outside/);
    expect(privacyViolations("player0", snap({ cards: [card("other", "100")] }), false).join("\n")).toMatch(/1 card\(s\) outside/);
  });

  it("lets the held finished hand show its result and revealed cards once the chain has moved on", () => {
    // The felt holds hand 200 for a few seconds after it settled; its hand number still reads 200 and its result panel is there.
    const held = snap({ hand: "200", resultHand: "200", cards: [card("result"), card("revealed", "200")] });
    expect(privacyViolations("player0", held, false, new Set(["200"]), null)).toEqual([]);
    expect(privacyViolations("player0", held, false, new Set(["200"]), "201")).toEqual([]);
  });

  it("still fails the result and revealed cards of a hand the chain has open", () => {
    const early = snap({ hand: "200", resultHand: "200", cards: [card("result"), card("revealed", "200")] });
    const found = privacyViolations("player0", early, false, new Set(["200"]), "200").join("\n");
    expect(found).toMatch(/result panel of hand 200 .* still running/);
    expect(found).toMatch(/revealed card of hand 200 is shown while that hand is still running/);
  });

  it("keeps the spectator and running-result rules", () => {
    expect(privacyViolations("spectator", snap({ cards: [card("own")] }), true).join("\n")).toMatch(/hole cards/);
    expect(privacyViolations("spectator", snap({ bodyText: `seat 0x${"a".repeat(40)}` }), true).join("\n")).toMatch(/wallet address/);
    expect(privacyViolations("player0", snap({ hand: "100", resultHand: "100", cards: [card("result")] }), false).join("\n")).toMatch(/still running/);
    expect(privacyViolations("spectator", snap({ cards: [card("revealed", "100")] }), true)).toEqual([]);
  });
});

describe("sign-in: the profile form and the way back", () => {
  it("knows the form and the table by their paths", () => {
    expect(onWelcomePage("http://localhost:3100/welcome?next=%2Ftable%2F1")).toBe(true);
    expect(onWelcomePage("http://localhost:3100/table/1")).toBe(false);
    expect(onTablePage("http://localhost:3100/table/1")).toBe(true);
    expect(onTablePage("http://localhost:3100/account")).toBe(false);
    expect(onWelcomePage("not a url")).toBe(false);
  });

  it("claims on the form, is done on a table that wants only a key, and waits otherwise", () => {
    expect(signInOutcome("http://localhost:3100/welcome?next=%2Ftable%2F1", null)).toBe("claim");
    expect(signInOutcome("http://localhost:3100/table/1", "needs-session-key")).toBe("done");
    expect(signInOutcome("http://localhost:3100/table/1", "ready")).toBe("done");
    expect(signInOutcome("http://localhost:3100/table/1", "needs-profile")).toBeUndefined();
    expect(signInOutcome("http://localhost:3100/table/1", "needs-sign-in")).toBeUndefined();
    expect(signInOutcome("http://localhost:3100/table/1", null)).toBeUndefined();
  });
});

describe("game channel frames", () => {
  const result = { handId: "7", voided: false, board: [], seats: [], rake: "0", uncalled: "0", pots: [] };
  it("takes the result of a result frame, keeping fields it does not know", () => {
    const parsed = resultFromFrame(JSON.stringify({ type: "result", table: 1, result: { ...result, extra: 1 } }));
    expect(parsed?.handId).toBe("7");
    expect((parsed as unknown as { extra: number }).extra).toBe(1);
  });
  it("ignores other frames and broken text", () => {
    expect(resultFromFrame(JSON.stringify({ type: "state", state: {} }))).toBeNull();
    expect(resultFromFrame("{")).toBeNull();
    expect(resultFromFrame(JSON.stringify({ type: "result", result: { handId: 7 } }))).toBeNull();
  });
});

function receipt(over: Partial<HandResultView> = {}): HandResultView {
  return {
    handId: "9", voided: false, board: [], rake: "0", uncalled: "0",
    seats: [
      { seat: 0, username: "a", folded: false, hole: [1, 2], committed: "100", payout: "100", bot: false },
      { seat: 2, username: "b", folded: false, hole: [3, 4], committed: "100", payout: "0", bot: false },
    ],
    pots: [{ amount: "100", winners: [{ seat: 0, amount: "100" }] }],
    ...over,
  };
}
const settlement = (over: Partial<ChainSettlement> = {}): ChainSettlement => ({ seatNumbers: [0, 2], payouts: [100n, 0n], uncalled: 0n, ...over });

describe("receipt pots against the receipt and the chain", () => {
  it("accepts a plain hand", () => {
    expect(potsProblems("h9", receipt(), settlement())).toEqual([]);
  });

  it("accepts a side pot with an uncalled return: pots plus the uncalled part equal each payout", () => {
    const r = receipt({
      uncalled: "30",
      seats: [
        { seat: 0, username: "a", folded: false, hole: [1, 2], committed: "50", payout: "120", bot: false },
        { seat: 1, username: "b", folded: false, hole: [3, 4], committed: "80", payout: "0", bot: false },
        { seat: 2, username: "c", folded: false, hole: [5, 6], committed: "80", payout: "0", bot: false },
        { seat: 4, username: "d", folded: false, hole: [7, 8], committed: "110", payout: "30", bot: false },
      ],
      pots: [{ amount: "120", winners: [{ seat: 0, amount: "120" }] }],
    });
    // Seat 0 wins the pot of 120; seat 4 gets its 30 back and is in no pot.
    expect(potsProblems("h9", r, { seatNumbers: [0, 1, 2, 4], payouts: [120n, 0n, 0n, 30n], uncalled: 30n })).toEqual([]);
  });

  it("flags a receipt payout that differs from the chain's", () => {
    expect(potsProblems("h9", receipt(), settlement({ payouts: [99n, 0n] })).join("\n")).toMatch(/seat 0 payout 100 on the receipt, 99 on the chain/);
  });

  it("flags a seat missing from the chain's settlement and a differing uncalled", () => {
    expect(potsProblems("h9", receipt(), settlement({ seatNumbers: [0] })).join("\n")).toMatch(/seat 2 is on the receipt but not in the chain/);
    expect(potsProblems("h9", receipt(), settlement({ uncalled: 5n })).join("\n")).toMatch(/uncalled 0 on the receipt, 5 on the chain/);
  });

  it("flags winners that do not add up to their pot", () => {
    const r = receipt({ pots: [{ amount: "100", winners: [{ seat: 0, amount: "90" }] }] });
    expect(potsProblems("h9", r, null).join("\n")).toMatch(/pot 1 is 100 but its winners add up to 90/);
  });

  it("flags a seat whose pots exceed its payout, and chips outside every pot that the uncalled amount does not explain", () => {
    const over = receipt({ pots: [{ amount: "150", winners: [{ seat: 0, amount: "150" }] }] });
    expect(potsProblems("h9", over, null).join("\n")).toMatch(/seat 0 wins 150 over the pots but its payout is only 100/);
    const extra = receipt({ pots: [{ amount: "60", winners: [{ seat: 0, amount: "60" }] }] });
    expect(potsProblems("h9", extra, null).join("\n")).toMatch(/payouts beyond the pots add up to 40, the receipt's uncalled is 0/);
  });

  it("flags two seats holding chips that are in no pot", () => {
    const r = receipt({
      uncalled: "20",
      seats: [
        { seat: 0, username: "a", folded: false, hole: null, committed: "50", payout: "10", bot: false },
        { seat: 2, username: "b", folded: false, hole: null, committed: "50", payout: "10", bot: false },
      ],
      pots: [],
    });
    expect(potsProblems("h9", r, null).join("\n")).toMatch(/2 seats got chips back/);
  });

  it("checks nothing in pots when the server sent none, and skips a voided hand", () => {
    const { pots: _pots, ...rest } = receipt();
    expect(potsProblems("h9", rest as HandResultView, settlement())).toEqual([]);
    expect(potsProblems("h9", receipt({ voided: true, pots: [{ amount: "1", winners: [] }] }), settlement({ payouts: [1n, 1n] }))).toEqual([]);
  });
});

describe("hand fee: seat stacks on the page against the chain", () => {
  const FEE = 10n ** 13n;
  it("a stack on the page equals the chain's seat stack, which is net of the fee while the hand is open", () => {
    expect(stackParityProblems("seat 1", 990n * FEE, 990n * FEE)).toEqual([]);
    expect(stackParityProblems("seat 1", 1000n * FEE, 990n * FEE).join("\n")).toMatch(/seat 1: stack .* on the page, .* on the chain/);
  });
  it("a missing page amount is a problem, not a pass", () => {
    expect(stackParityProblems("seat 1", null, 5n).join("\n")).toMatch(/no readable stack/);
  });
  it("a hand-end check compares every occupied seat of a page with the chain and names each mismatch", () => {
    const chain = new Map([[0, 5n], [1, 7n]]);
    expect(handStackProblems("h1 p0", [{ n: 0, stack: 5n }, { n: 1, stack: 7n }], chain)).toEqual([]);
    expect(handStackProblems("h1 p0", [{ n: 0, stack: 5n }, { n: 1, stack: 8n }], chain).join("\n")).toMatch(/h1 p0 seat 1: stack 8 on the page, 7 on the chain/);
    expect(handStackProblems("h1 p0", [{ n: 2, stack: 1n }], chain).join("\n")).toMatch(/seat 2.*no stack/);
  });
  it("the fee text on the sit dialog and the top bar shows the table's fee exactly", () => {
    expect(feeTextProblems("p0", FEE, "Hand fee 100 chips per hand. Each hand...", "Hand fee 100 chips per hand")).toEqual([]);
    expect(feeTextProblems("p0", FEE, null, "Hand fee 100 chips per hand").join("\n")).toMatch(/sit-hand-fee.*missing/);
    expect(feeTextProblems("p0", FEE, "Hand fee 100 chips per hand", null).join("\n")).toMatch(/hand-fee.*missing/);
    expect(feeTextProblems("p0", FEE, "Hand fee 1,000 chips per hand", "Hand fee 100 chips per hand").join("\n")).toMatch(/sit-hand-fee.*1,000/);
    expect(feeTextProblems("p0", FEE, "Hand fee 100 chips per hand", "Hand fee 0 chips per hand").join("\n")).toMatch(/hand-fee.*0 chips/);
    expect(feeTextProblems("p0", 0n, null, null)).toEqual([]);
  });
  it("a seat with a stack equal to or below the fee is not dealt in", () => {
    expect(isDealtIn(FEE, FEE)).toBe(false);
    expect(isDealtIn(FEE - 1n, FEE)).toBe(false);
    expect(isDealtIn(FEE + 1n, FEE)).toBe(true);
    expect(isDealtIn(1n, 0n)).toBe(true);
  });
  it("a buy-in must reach the minimum and keep the stack above the fee", () => {
    expect(buyInProblem(20n * FEE, 20n * FEE, FEE)).toBeNull();
    expect(buyInProblem(19n * FEE, 20n * FEE, FEE)).toMatch(/below the minimum/);
    expect(buyInProblem(FEE, 0n, FEE)).toMatch(/not above the hand fee/);
  });
});

describe("hand fee on the receipt", () => {
  const FEE = 10n ** 13n;
  const feeReceipt = (over: Partial<HandResultView> = {}): HandResultView => {
    const base = receipt();
    return {
      ...base,
      handFeeTotal: (FEE * 2n).toString(),
      seats: base.seats.map((s) => ({ ...s, handFee: FEE.toString() })),
      ...over,
    };
  };
  it("accepts a fee on every dealt-in seat that matches the chain and is not part of the pots", () => {
    expect(potsProblems("h9", feeReceipt(), settlement({ handFee: FEE }))).toEqual([]);
  });
  it("flags a seat fee that differs from the chain's", () => {
    const r = feeReceipt();
    r.seats[1] = { ...r.seats[1]!, handFee: "1" };
    expect(potsProblems("h9", r, settlement({ handFee: FEE })).join("\n")).toMatch(/seat 2 fee 1 on the receipt, 10000000000000 on the chain/);
  });
  it("flags a total that is not the sum of the seats' fees", () => {
    expect(potsProblems("h9", feeReceipt({ handFeeTotal: "5" }), null).join("\n")).toMatch(/fee total 5 .*add up to/);
  });
  it("still accepts a receipt with no fee fields", () => {
    expect(potsProblems("h9", receipt(), settlement({ handFee: FEE }))).toEqual([]);
  });
});
