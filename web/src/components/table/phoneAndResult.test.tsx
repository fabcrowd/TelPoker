import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTracker, trackState } from "../../lib/table/actionLog";
import { tableState } from "../../lib/table/fixtures";
import { potWinners, seatOutcome } from "../../lib/table/heldResult";
import { FLAT_QUERY, LAYOUTS, MIN_TEXT_FIT, PORTRAIT_BAND, PORTRAIT_MAX_PX, UPRIGHT_QUERY } from "../../lib/table/layout";
import { forceReducedMotion } from "../../lib/table/motion";
import { handSummary, resultLines } from "../../lib/table/resultLines";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { ActionArea } from "./ActionArea";
import { ResultPanel } from "./ResultPanel";
import { Stage, type StageProps } from "./Stage";

const NOW = 1_700_000_000_000;
const E = 10n ** 18n;
const w = (n: number): string => (BigInt(n) * E).toString();
const table = tableState();
const legal = { fold: true, check: false, call: w(1), raiseMin: w(4), raiseMax: w(90) };
const turnOf = (seat: number, deadlineMs = NOW + 20_000) => ({ seat, seq: 3, deadlineAt: 0, deadlineMs, legal }) as unknown as NonNullable<NonNullable<PublicTableState["hand"]>["turn"]>;
const handOf = (over: Partial<NonNullable<PublicTableState["hand"]>> = {}): NonNullable<PublicTableState["hand"]> => ({ handId: "4", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: w(3), betToMatch: w(2), turn: null, ...over });
const seatsOf = (...over: Array<Partial<PublicTableState["seats"][number]>>): PublicTableState["seats"] => table.seats.map((s, i) => ({ ...s, inHand: true, folded: false, ...over[i] }));
const live = (over: Partial<PublicTableState> = {}): PublicTableState => ({ ...table, status: "running", hand: handOf(), seats: seatsOf(), ...over });
const resultOf = (over: Partial<HandResultView> = {}): HandResultView => ({
  handId: "4", voided: false, board: [], rake: "0", uncalled: "0",
  seats: [
    { seat: 0, bot: false, username: "alice", folded: false, hole: null, committed: w(5), payout: w(3) },
    { seat: 1, bot: false, username: "bob", folded: false, hole: null, committed: w(2), payout: w(4) },
  ],
  pots: [{ amount: w(4), winners: [{ seat: 1, amount: w(4) }] }],
  ...over,
});
const stageProps: Omit<StageProps, "state" | "result"> = { mySeat: 0, hole: null, commitment: null, canSit: false, settings: DEFAULT_SETTINGS, layoutName: "land", nowMs: NOW, onSit: vi.fn(), tracker: emptyTracker() };
const area = (state: PublicTableState, more: Partial<Parameters<typeof ActionArea>[0]> = {}) => <ActionArea state={state} mySeat={0} nowMs={NOW} hint="" onAct={() => {}} {...more} />;
const css = (path: string): string => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  forceReducedMotion(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forceReducedMotion(null);
});

describe("won and returned chips", () => {
  it("counts only a pot as won", () => {
    expect(seatOutcome(resultOf(), 0)).toEqual({ kind: "returned", amount: 3n * E });
    expect(seatOutcome(resultOf(), 1)).toEqual({ kind: "won", amount: 4n * E });
    expect(seatOutcome(resultOf({ voided: true }), 1)).toBeNull();
  });

  it("uses the uncalled amount when the server sends no pots", () => {
    const old = resultOf({ pots: undefined, uncalled: w(3) });
    expect(seatOutcome(old, 0)).toEqual({ kind: "returned", amount: 3n * E });
    expect(seatOutcome(old, 1)).toEqual({ kind: "won", amount: 4n * E });
  });

  it("does not add an uncalled bet to what the winner won", () => {
    const seats = [{ ...resultOf().seats[0]!, payout: w(7) }, { ...resultOf().seats[1]!, payout: "0" }];
    expect(seatOutcome(resultOf({ seats, pots: [{ amount: w(4), winners: [{ seat: 0, amount: w(4) }] }] }), 0)).toEqual({ kind: "won", amount: 4n * E });
  });

  it("shows Won at the winner only, and a grey Uncalled at the other seat", () => {
    render(<Stage {...stageProps} state={live({ seats: seatsOf({ allIn: true }, {}) })} result={resultOf()} />);
    expect(screen.getByTestId("seat-1").querySelector(".tp-act.win")?.textContent).toBe("Won 4.00");
    expect(screen.getByTestId("seat-1").className).toContain("is-winner");
    expect(screen.getByTestId("seat-0").querySelector(".tp-act.returned")?.textContent).toBe("Uncalled bet returned 3.00");
    expect(screen.getByTestId("seat-0").querySelector(".tp-act.returned")?.getAttribute("title")).toMatch(/^Uncalled bet returned: 3/);
    expect(screen.getByTestId("seat-0").className).not.toContain("is-winner");
    expect(screen.getByTestId("seat-0").textContent).toContain("All in");
    expect(screen.getByTestId("seat-0").querySelector(".tp-act.allin")).toBeNull();
  });

  it("names only the pot winner when the server sends no pots", () => {
    const old = resultOf({ pots: undefined, uncalled: w(3) });
    expect(potWinners(old)).toEqual([{ seat: 1, amount: 4n * E }]);
    expect(resultLines(old, null)).toEqual(["bob wins 4.00"]);
  });

  it("keeps the tag's text in one element, so it wraps on the narrow stage", () => {
    render(<Stage {...stageProps} state={live()} result={resultOf()} />);
    expect(screen.getByTestId("seat-0").querySelector(".tp-act.returned")?.childNodes.length).toBe(1);
  });

  it("the receipt keeps an uncalled bet out of the payouts, for a loser and for a winner, and names it on its own line", () => {
    const { unmount } = render(<ResultPanel result={resultOf({ uncalled: w(3) })} onVerify={null} />);
    expect(screen.getByTestId("result-payout-0").textContent).toBe("0.00");
    expect(screen.getByTestId("result-payout-1").textContent).toBe("4.00");
    expect(screen.getByTestId("result-uncalled").textContent).toContain("Uncalled bet returned to alice: 3.00");
    unmount();
    const [alice, bob] = resultOf().seats;
    render(<ResultPanel result={resultOf({ uncalled: w(3), seats: [{ ...alice!, payout: w(7) }, { ...bob!, payout: "0" }], pots: [{ amount: w(4), winners: [{ seat: 0, amount: w(4) }] }] })} onVerify={null} />);
    expect(screen.getByTestId("result-payout-0").textContent).toBe("4.00");
    expect(screen.getByTestId("result-uncalled").textContent).toContain("alice: 3.00");
  });

  it("the receipt has no uncalled line when every chip was matched or the hand was voided", () => {
    const { rerender } = render(<ResultPanel result={resultOf()} onVerify={null} />);
    expect(screen.queryByTestId("result-uncalled")).toBeNull();
    rerender(<ResultPanel result={resultOf({ voided: true, uncalled: w(3) })} onVerify={null} />);
    expect(screen.queryByTestId("result-uncalled")).toBeNull();
  });
});

describe("the room dims only when the betting is closed", () => {
  const dims = (): boolean => /\bon\b|_on_/.test(document.querySelector('[class*="roomDim"]')?.className ?? "");
  it("stays lit while somebody can still act after an all-in", () => {
    render(<Stage {...stageProps} state={live({ hand: handOf({ turn: turnOf(1) }), seats: seatsOf({ allIn: true }, {}) })} result={null} />);
    expect(dims()).toBe(false);
  });
  it("dims when the board runs out", () => {
    render(<Stage {...stageProps} state={live({ seats: seatsOf({ allIn: true }, {}) })} result={null} />);
    expect(dims()).toBe(true);
  });
});

describe("the clock bar", () => {
  it("is one animation set from the deadline, and does not change while the clock runs", () => {
    const state = live({ hand: handOf({ turn: turnOf(0) }) });
    const { rerender } = render(area(state));
    const bar = screen.getByTestId("clock-bar");
    const total = state.rules.actionSeconds * 1000;
    expect(bar.style.getPropertyValue("--turn-ms")).toBe(`${total}ms`);
    const at = bar.style.getPropertyValue("--turn-at");
    expect(at).toBe(`${Math.max(-total, 20_000 - total)}ms`);
    vi.setSystemTime(NOW + 4000);
    rerender(area(state, { nowMs: NOW + 4000 }));
    expect(screen.getByTestId("clock-bar")).toBe(bar);
    expect(bar.style.getPropertyValue("--turn-at")).toBe(at);
  });
  it("is not running on another player's turn", () => {
    render(area(live({ hand: handOf({ turn: turnOf(1) }) })));
    expect(screen.queryByTestId("clock-bar")).toBeNull();
  });
});

describe("between hands", () => {
  it("says who won and that the next hand starts shortly, next to the unchanged turn line", () => {
    render(area(live({ hand: null }), { resultShowing: true, result: resultOf() }));
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Hand complete.");
    expect(screen.getByTestId("hand-summary").textContent).toBe("bob won 4.00Next hand starts shortly");
  });
  it("speaks to the player who won, and falls back on the state's last result", () => {
    render(area(live({ hand: null, lastResult: resultOf() }), { mySeat: 1, resultShowing: true }));
    expect(screen.getByTestId("hand-summary").textContent).toContain("You won 4.00");
  });
  it("names the hand, and keeps only the player's own pots when they won one", () => {
    const pots = [{ amount: w(4), winners: [{ seat: 1, amount: w(4) }] }, { amount: w(2), winners: [{ seat: 0, amount: w(2) }] }];
    expect(handSummary(resultOf({ pots }), 0)).toBe("Side pot: You won 2.00");
    expect(handSummary(resultOf({ pots }), 3)).toBe("Main pot: bob won 4.00 · Side pot: alice won 2.00");
    expect(handSummary(resultOf({ voided: true }), 0)).toBeNull();
  });
  it("promises no next hand at a table that is not running", () => {
    render(area(live({ hand: null, status: "halted" }), { resultShowing: true, result: resultOf() }));
    expect(screen.getByTestId("hand-summary").textContent).not.toContain("Next hand");
  });
});

describe("the action area on a phone", () => {
  beforeEach(() => vi.stubGlobal("innerWidth", 390));

  it("drops the log and shows the turn line to screen readers only", () => {
    render(area(live({ hand: handOf({ turn: turnOf(1) }) }), { log: () => <aside data-testid="log" />, ownHandName: "Pair of kings" }));
    expect(screen.queryByTestId("log")).toBeNull();
    expect(screen.getByTestId("turn-indicator").className).toBe("sr-only");
    expect(screen.getByTestId("turn-indicator").textContent).toContain("to act");
    expect(screen.getByTestId("own-hand-name").textContent).toBe("Pair of kings");
    expect(screen.getByTestId("pre-actions")).toBeTruthy();
    expect(screen.queryByTestId("action-bar")).toBeNull();
  });
  it("shows the three buttons in place of the queue on the player's turn", () => {
    render(area(live({ hand: handOf({ turn: turnOf(0) }) })));
    expect(screen.queryByTestId("pre-actions")).toBeNull();
    for (const id of ["act-fold", "act-call", "act-raise", "act-raise-amount", "act-preset-3", "to-call", "pot-odds"]) expect(screen.getByTestId(id)).toBeTruthy();
  });
  it("has four quick raises upright, and all six on a wide screen", () => {
    const names = (): (string | null)[] => [...document.querySelectorAll('[data-testid^="act-preset-"]')].map((e) => e.textContent);
    const { unmount } = render(area(live({ hand: handOf({ turn: turnOf(0) }) })));
    expect(names()).toEqual(["2.5x", "3x", "Pot", "All-in"]);
    unmount();
    const flop = render(area(live({ hand: handOf({ street: 1, turn: turnOf(0) }) })));
    expect(names()).toEqual(["25%", "50%", "Pot", "All-in"]);
    flop.unmount();
    vi.stubGlobal("innerWidth", 1440);
    render(area(live({ hand: handOf({ turn: turnOf(0) }) })));
    expect(names()).toEqual(["2.2x", "2.5x", "3x", "4x", "Pot", "All-in"]);
  });
  it("drops the clock from the own plate and gives the name a row of its own on the low oval", () => {
    const module = css("src/components/table/Table.module.css");
    const lamplight = css("src/app/table/lamplight.css");
    expect(module).toContain(":global(.tp-stage.portrait:not(.short)) .heroTurn time { display: none; }");
    expect(lamplight).toContain('.tp-stage.portrait[data-low="true"] .tp-seat.is-hero.is-acting .tp-plate .name { flex-basis: 100%; }');
  });
  it("gives the upright bar no notes row for a testnet notice", () => {
    const module = css("src/components/table/Table.module.css");
    expect(module).not.toContain("tp-testnet");
    expect(module).toContain(".topBar .notes { grid-area: notes; flex-wrap: nowrap; }");
  });
  it("lets the result give way to the invite beside it, so a long one never pushes the button off the screen", () => {
    const module = css("src/components/table/Table.module.css");
    expect(module).toContain(`.actionArea[data-seated] .actionMain:not(:has(.handLine)):not(:has(.preRow)) > div:has(> [data-testid="band-invite"]) > .actionHint { flex: 1 1 0; min-width: 0; }`);
  });
  it("has no This hand panel on the narrow stage", () => {
    render(<Stage {...stageProps} layoutName="port" state={live()} result={null} />);
    expect(screen.queryByTestId("compact-log")).toBeNull();
  });
  it("draws the heights the layout plan counts with", () => {
    const module = css("src/components/table/Table.module.css");
    const lamplight = css("src/app/table/lamplight.css");
    const b = PORTRAIT_BAND;
    expect(module).toContain(`@media (max-width: ${PORTRAIT_MAX_PX}px), ${FLAT_QUERY} {\n  .actionArea { min-height: calc(${b.minH}px + env(safe-area-inset-bottom));`);
    expect(module).toContain(`.actionMain { justify-content: flex-start; gap: ${b.gap}px; padding: ${b.padTop}px 0 ${b.padBottom}px; }`);
    expect(module).toContain(`.handLine { flex: none; height: ${b.line}px;`);
    expect(lamplight).toContain(`.tp .tp-action { min-height: ${b.buttons}px; height: ${b.buttons}px;`);
    expect(lamplight).toContain(`.tp-slider { position: relative; flex: 1 1 160px; min-width: 90px; height: ${b.slider}px;`);
    expect(lamplight).toContain(`.tp-preset { min-width: 56px; min-height: ${b.presets}px;`);
  });
});

describe("focus rings on the dark table page", () => {
  const luminance = (hex: string): number => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  it("use a token of at least 3:1 on every dark surface", () => {
    const text = css("src/app/globals.css");
    const token = (name: string): string => new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(text)?.[1] ?? "#000000";
    // The whole site is dark since 2026-12-22, so the brass ring is the site's one focus rule.
    expect(text).toContain("\n:focus-visible { outline: 3px solid var(--brass-300); outline-offset: 2px; }");
    for (const ink of ["ink-900", "ink-850", "ink-800", "ink-750", "ink-700", "ink-600"]) {
      expect((luminance(token("brass-300")) + 0.05) / (luminance(token(ink)) + 0.05), ink).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("the upright phone's controls", () => {
  const turnState = live({ hand: handOf({ turn: turnOf(0, NOW + 14_000) }) });

  it("shows the seconds left beside the hand's name on my turn", () => {
    vi.stubGlobal("innerWidth", 390);
    render(area(turnState));
    expect(screen.getByTestId("turn-seconds").textContent).toBe("14 s");
  });

  it("shows no seconds line on a wide screen", () => {
    vi.stubGlobal("innerWidth", 1440);
    render(area(turnState));
    expect(screen.queryByTestId("turn-seconds")).toBeNull();
  });

  it("has the presets on one row and the amount and the slider on the next", () => {
    const lamplight = css("src/app/table/lamplight.css");
    const phone = lamplight.slice(lamplight.indexOf(`@media ${UPRIGHT_QUERY} {`));
    expect(phone).toContain(".tp-presets { order: 0; flex: 1 1 100%;");
    expect(phone).toContain(".tp-preset { flex: 1 1 0; min-width: 0;");
    expect(phone).toContain(".tp-slider { order: 2;");
    expect(lamplight).toContain(".tp-stage.portrait { --c-board: 45px; --c-hero: 59px; --c-opp: 28px; --c-shown: 42px; }");
  });
});

describe("the upright phone's hand number while the result shows", () => {
  const hole = { handId: "4", seat: 0, cards: [12, 25], salt: "0x11" } as unknown as NonNullable<StageProps["hole"]>;
  it.each([
    ["watching, the hand still in the state", live()],
    ["watching, the state has dropped the hand", live({ hand: null })],
  ] as const)("is drawn once when %s", (_what, state) => {
    render(<Stage {...stageProps} layoutName="port" mySeat={null} state={state} result={resultOf()} />);
    expect(screen.getAllByTestId("felt-hand").map((e) => e.textContent?.trim().startsWith("Hand 4"))).toEqual([true]);
  });
  it("is left to the Receipt while the viewer holds cards, which keeps the chain note", () => {
    render(<Stage {...stageProps} layoutName="port" hole={hole} commitment="match" state={live()} result={resultOf()} />);
    expect(screen.queryByTestId("felt-hand")).toBeNull();
    expect(screen.getByTestId("commitment-ok").textContent).toBe("Cards match chain");
  });
  it("writes a 13-digit number in full for a watcher", () => {
    render(<Stage {...stageProps} layoutName="port" mySeat={null} state={live({ hand: handOf({ handId: "1798334590143" }) })} result={null} />);
    expect(screen.getByTestId("felt-hand").textContent).toContain("Hand 1,798,334,590,143");
  });
  it("gives way to the next hand's number", () => {
    render(<Stage {...stageProps} layoutName="port" mySeat={null} state={live({ hand: handOf({ handId: "5" }) })} result={resultOf()} />);
    expect(screen.getByTestId("felt-hand").textContent).toContain("Hand 5");
  });
});

describe("amounts in big blinds", () => {
  const bb = { ...DEFAULT_SETTINGS, units: "bb" as const };
  const state = live({ rules: { ...table.rules, smallBlind: w(1), bigBlind: w(2) }, hand: handOf({ pot: w(30) }), seats: seatsOf({ stack: w(200), streetBet: w(5) }, { stack: w(90) }) });

  it("shows stacks, bets and the pot in big blinds, with the TEL value in the title and data-wei unchanged", () => {
    render(<Stage {...stageProps} settings={bb} state={state} result={null} />);
    const stack = screen.getByTestId("seat-0-stack");
    expect([stack.textContent, stack.title, stack.getAttribute("data-wei")]).toEqual(["100 BB", "200.00 TEL", w(200)]);
    const pot = screen.getByTestId("pot");
    expect([pot.textContent, pot.title, pot.getAttribute("data-wei")]).toEqual(["15 BB", "30.00 TEL", w(30)]);
    const bet = screen.getByTestId("seat-0-bet");
    expect([bet.textContent, bet.title]).toEqual(["2.5 BB", "5.00 TEL"]);
  });
  it("changes nothing in TEL", () => {
    render(<Stage {...stageProps} state={state} result={null} />);
    expect([screen.getByTestId("seat-0-stack").textContent, screen.getByTestId("seat-0-stack").title]).toEqual(["200.00 TEL", ""]);
    expect(screen.getByTestId("pot").textContent).toBe("30.00");
  });
  it("shows the result and the log in big blinds", () => {
    const tracker = trackState(emptyTracker(), live({ rules: state.rules, seats: seatsOf({ streetBet: w(1) }, { streetBet: w(2) }) }));
    render(<Stage {...stageProps} settings={bb} tracker={tracker} state={{ ...state, hand: null }} result={resultOf()} />);
    expect(screen.getByTestId("seat-1").querySelector(".tp-act.win")?.textContent).toBe("Won 2 BB");
    expect(screen.getByTestId("result-line").textContent).toContain("bob wins 2 BB");
    expect(screen.getByTestId("compact-log").textContent).toContain("Big blind 1 BB");
  });
  it("keeps what is pressed in TEL and only the odds line in big blinds", () => {
    // "To win" is added up from the seats, so they must hold the chips the pot says.
    const seats = state.seats.map((x) => ({ ...x, committed: w(15) }));
    render(area({ ...state, seats, hand: handOf({ pot: w(30), turn: turnOf(0) }) }, { units: "bb" }));
    expect(screen.getByTestId("to-call").textContent).toBe("0.5 BB to win 15 BB");
    expect(screen.getByTestId("to-call").title).toBe("1.00 TEL to win 30.00 TEL");
    expect(screen.getByTestId("act-call").textContent).toContain("1.00");
    expect(screen.getByTestId("act-raise").textContent).toContain("4.00");
  });
});

describe("the CSS and the layout plan use the same sizes", () => {
  it("has the seat widths and the stage shapes of the plan", () => {
    const lamplight = css("src/app/table/lamplight.css");
    expect(lamplight).toContain(".tp-stage.portrait .tp-seat { width: 80px; }");
    expect(lamplight).toContain(".tp-stage .tp-act { font-size: max(12px, calc(11px / var(--fit, 1))); }");
    expect(LAYOUTS.port.w).toBe(390);
  });

  it("keeps the Receipt button's text at 11 px on screen at the smallest phone scale", () => {
    const rule = /\.resultRow \.receiptInRow \{[^}]*font-size: max\((\d+)px, min\((\d+)px, calc\(12px \/ var\(--fit, 1\)\)\)\);/.exec(css("src/components/table/Table.module.css"));
    const [floor, cap] = [Number(rule?.[1]), Number(rule?.[2])];
    for (const layout of ["port", "short"] as const) {
      const fit = MIN_TEXT_FIT[layout];
      expect(Math.min(cap, Math.max(floor, 12 / fit)) * fit, layout).toBeGreaterThanOrEqual(11);
    }
  });
});
