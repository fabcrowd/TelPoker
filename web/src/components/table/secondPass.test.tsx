// The second pass of the table's polish: the phone's "?" hint, the winner pill, the settings' segmented controls, the phone's press
// areas and the names of the landmarks. jsdom lays nothing out, so sizes are asserted as CSS rules and shapes as markup.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTracker } from "../../lib/table/actionLog";
import { tableState } from "../../lib/table/fixtures";
import { boardBox, FLAT_QUERY, heroCardsBox, LAYOUTS, resultRowPlan } from "../../lib/table/layout";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { BOT_MARK } from "../../lib/botMark";
import { ActionArea } from "./ActionArea";
import { Stage } from "./Stage";

const E = 10n ** 18n;
const w = (n: number): string => (BigInt(n) * E).toString();
const css = (path: string): string => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const moduleCss = (): string => css("src/components/table/Table.module.css");

beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function myTurn(): PublicTableState {
  const s = tableState();
  return {
    ...s,
    hand: { handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: w(3), betToMatch: w(2), turn: { seat: 0, seq: 1, legal: { fold: true, check: false, call: w(2), raiseMin: w(4), raiseMax: w(100) }, deadlineMs: Date.now() + 30000 } },
  };
}

describe("the hint on a phone", () => {
  const HELP = "What do these buttons do?";
  const narrow = (width: number): void => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  };
  beforeEach(() => narrow(390));
  afterEach(() => narrow(1024));
  const area = (explain: boolean, onHideTips: () => void = () => undefined) => <ActionArea state={myTurn()} mySeat={0} nowMs={Date.now()} hint="" ownHandName="Pair of fours" explain={explain} onHideTips={onHideTips} onAct={() => undefined} />;

  it("is pulled by a ? button at the end of the hand's line, not pushed", () => {
    render(area(true));
    expect(screen.queryByTestId("turn-hint")).toBeNull();
    const help = screen.getByRole("button", { name: HELP });
    expect(help.textContent).toBe("?");
    expect(screen.getByTestId("your-hand").parentElement!.contains(help)).toBe(true);
    fireEvent.click(help);
    expect(screen.getByTestId("turn-hint-text").textContent).toMatch(/^Call puts in .+ to stay in\./);
  });

  it("has Hide tips inside the popover, and no button with the setting off", () => {
    const onHide = vi.fn();
    const { rerender } = render(area(true, onHide));
    fireEvent.click(screen.getByRole("button", { name: HELP }));
    fireEvent.click(screen.getByRole("button", { name: "Hide tips" }));
    expect(onHide).toHaveBeenCalledTimes(1);
    rerender(area(false));
    expect(screen.queryByRole("button", { name: HELP })).toBeNull();
  });

  it("is not offered on a phone held sideways, where its press area cannot reach 44 px", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === FLAT_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
    render(area(true));
    expect(screen.getByTestId("your-hand")).toBeTruthy();
    expect(screen.queryByRole("button", { name: HELP })).toBeNull();
  });

  it("moves the pot odds from the hand's line into the popover", () => {
    render(area(true));
    fireEvent.click(screen.getByRole("button", { name: HELP }));
    expect(screen.getByTestId("turn-hint-odds").textContent).toBe(`Pot odds ${screen.getByTestId("pot-odds").textContent}. Your call as a share of the final pot. A lower number is a better price.`);
    expect(moduleCss()).toContain(".handLine:has([data-term=\"help\"]) .oddsList { display: none; }");
  });
});

describe("the winner's line on the felt", () => {
  const name = "abcdefghij0123456789";
  const result: HandResultView = {
    handId: "4", voided: false, board: [], rake: "0", uncalled: "0",
    seats: [{ seat: 1, bot: true, username: name, folded: false, hole: null, committed: w(2), payout: w(123456789) }],
    pots: [{ amount: w(123456789), winners: [{ seat: 1, amount: w(123456789) }] }],
  };
  const stage = () => <Stage state={{ ...tableState(), hand: null }} result={result} mySeat={0} hole={null} commitment={null} canSit={false} settings={DEFAULT_SETTINGS} layoutName="port" nowMs={0} onSit={vi.fn()} tracker={emptyTracker()} showReceiptChip onOpenReceipt={() => undefined} />;

  it("keeps the name, the tag and the whole amount, on two lines, and drops only the hand's words from a one-pot hand", () => {
    render(stage());
    const pill = screen.getByTestId("result-line");
    const top = pill.querySelector("[data-part=top]")!;
    const bottom = pill.querySelector("[data-part=bottom]")!;
    expect(top.querySelector("[data-part=name]")!.textContent).toBe(name);
    expect(top.textContent).toBe(name + "BOT");
    expect(bottom.querySelector("[data-part=amount]")!.textContent).toMatch(/^wins 123,456,789([.]00)?$/);
    expect(bottom.contains(screen.getByTestId("receipt-chip"))).toBe(true);
    expect(pill.textContent).not.toContain(BOT_MARK);
  });

  it("leaves the hand's words to the dock, and keeps a short result on one line", () => {
    const short: HandResultView = { ...result, board: [0, 1, 2, 3, 4], seats: [{ seat: 0, bot: false, username: "alice", folded: false, hole: [5, 6], committed: w(2), payout: w(4) }], pots: [{ amount: w(4), winners: [{ seat: 0, amount: w(4) }] }] };
    render(<Stage state={{ ...tableState(), hand: null }} result={short} mySeat={0} hole={null} commitment={null} canSit={false} settings={DEFAULT_SETTINGS} layoutName="port" nowMs={0} onSit={vi.fn()} tracker={emptyTracker()} />);
    const pill = screen.getByTestId("result-line");
    expect(pill.textContent).toMatch(/^Youwin 4([.]00)?$|^You win 4([.]00)?$/);
    expect(pill.querySelector("[data-part=top]")).toBeNull();
  });

  const narrowPill = (seats: HandResultView["seats"], pots: HandResultView["pots"]): HTMLElement => {
    render(<Stage state={{ ...tableState(), hand: null }} result={{ ...result, seats, pots }} mySeat={null} hole={null} commitment={null} canSit={false} settings={DEFAULT_SETTINGS} layoutName="port" nowMs={0} onSit={vi.fn()} tracker={emptyTracker()} />);
    return screen.getByTestId("result-line");
  };
  const player = (seat: number, username: string, bot = false) => ({ seat, bot, username, folded: false, hole: null, committed: w(2), payout: w(4) });

  it("reads a split as the first name and how many more, never a cut list", () => {
    const pill = narrowPill([player(0, "alexandrina", true), player(1, "bartholomew"), player(2, "cleo")], [{ amount: w(12), winners: [0, 1, 2].map((seat) => ({ seat, amount: w(4) })) }]);
    const top = pill.querySelector("[data-part=top]")!;
    expect(top.querySelector("[data-part=name]")!.textContent).toBe("alexandrina");
    expect(top.textContent).toBe("alexandrinaBOT +2 more");
    expect(pill.querySelector("[data-part=amount]")!.textContent).toMatch(/^split 12([.]00)?$/);
    expect(pill.textContent).not.toContain("bartholomew");
  });

  it("names the pot when there were more, so that one winner is not read as taking all", () => {
    const pill = narrowPill([player(0, "al"), player(1, "bo")], [{ amount: w(6), winners: [{ seat: 0, amount: w(6) }] }, { amount: w(4), winners: [{ seat: 1, amount: w(4) }] }]);
    expect(pill.querySelector("[data-part=top]")!.textContent).toBe("Main: al+1 pot");
    expect(pill.querySelector("[data-part=amount]")!.textContent).toMatch(/^wins 6([.]00)?$/);
  });

  it("has room for one counter only: a split main pot keeps its label and counts its winners", () => {
    const pill = narrowPill([player(0, "al", true), player(1, "bo")], [{ amount: w(6), winners: [{ seat: 0, amount: w(3) }, { seat: 1, amount: w(3) }] }, { amount: w(4), winners: [{ seat: 1, amount: w(4) }] }]);
    expect(pill.querySelector("[data-part=top]")!.textContent).toBe("Main: alBOT +1 more");
  });

  it("is never wider on a phone than the gap between the side seats' revealed cards", () => {
    render(stage());
    expect(screen.getByTestId("result-line").style.maxWidth).toBe(resultRowPlan(LAYOUTS.port, 1, "m").box.w + "px");
    expect(resultRowPlan(LAYOUTS.port, 1, "m").box.w).toBe(226);
    const module = moduleCss();
    expect(module).toMatch(/[.]winName [{][^}]*overflow: hidden; text-overflow: ellipsis;/);
    expect(module).toContain(".winLong { min-width: 5ch; }");
    expect(module).toContain(".winAmount { flex: none;");
    expect(module).toContain(".winTop, .winBottom { display: flex; align-items: center; justify-content: center; max-width: 100%; height: 16px; }");
    expect(module).toContain(":global(.tp-stage.portrait) .resultLines.tall { padding-block: 1px; }");
  });

  it("ends its two lines above the viewer's cards at every card size", () => {
    for (const cards of ["s", "m", "l"] as const) {
      const view = render(<Stage state={{ ...tableState(), hand: null }} result={result} mySeat={0} hole={null} commitment={null} canSit={false} settings={{ ...DEFAULT_SETTINGS, cards }} layoutName="port" nowMs={0} onSit={vi.fn()} tracker={emptyTracker()} />);
      const top = Number.parseFloat(screen.getByTestId("result-line").style.top);
      const board = boardBox(LAYOUTS.port, cards);
      expect(top).toBeGreaterThan(board.y + board.h);
      // 1 px of padding above and below two 16 px lines.
      expect(top + 34).toBeLessThanOrEqual(heroCardsBox(LAYOUTS.port, cards).y);
      view.unmount();
    }
  });
});

describe("the settings' segmented controls", () => {
  it("share the row, wrap only as a whole, and are 44 px tall on a narrow screen", () => {
    const module = moduleCss();
    expect(module).toContain(".settingRow .tp-seg { display: flex; flex: 1 0 auto; max-width: 100%; min-width: 0; }");
    expect(module).toContain(".settingRow .tp-seg > * { flex: 1 1 0; justify-content: center; min-width: 0; min-height: 36px; padding: 0 4px;");
    expect(module).toContain("@media (max-width: 1100px) {\n  .settingRow .tp-seg > * { min-height: 44px; }\n}");
    expect(module).not.toContain(".settingRow .tp-seg { flex-wrap: wrap;");
  });
});

describe("press areas on a phone", () => {
  it("are 44 px for the pill's Receipt, the watcher's way to other tables and How this table works", () => {
    const module = moduleCss();
    expect(module).toContain(".receiptInRow::after { content: \"\"; position: absolute; left: -8px; right: -8px; top: 50%; height: calc(44px / var(--fit, 1));");
    expect(module).toContain(".signInBar > a[data-testid=\"other-tables\"] { flex: 2 1 0; min-height: 44px; }");
    // Anchored to the bar's bottom edge, so it stays off the chat line under the bar.
    expect(module).toContain(".notes .howLink::after { top: auto; bottom: -5px; translate: none; }");
  });
});

describe("the action area's landmarks", () => {
  it("each have their own name", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 1400 } as DOMRect);
    render(<ActionArea state={myTurn()} mySeat={0} nowMs={Date.now()} hint="" onAct={() => undefined} />);
    expect(screen.getByRole("complementary", { name: "Your turn queue" })).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Your hand" })).toBeTruthy();
    vi.restoreAllMocks();
  });
});
