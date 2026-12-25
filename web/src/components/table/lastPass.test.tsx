// The last pass on the table: the column's title on my turn, the sideways result line, the bar's press areas on an upright phone,
// and the props the practice table passes. jsdom lays nothing out, so sizes are asserted as CSS rules and shapes as markup.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTracker } from "../../lib/table/actionLog";
import { tableState } from "../../lib/table/fixtures";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { ActionArea } from "./ActionArea";
import { Drawer } from "./Drawer";
import { SettingsPanel } from "./SettingsPanel";
import { Stage } from "./Stage";
import { Term } from "./Term";

vi.mock("next/link", () => ({ default: ({ children, ...rest }: { children: unknown }) => <a data-next-link="true" {...(rest as object)}>{children as never}</a> }));

beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const w = (n: number): string => (BigInt(n) * 10n ** 18n).toString();

function spot(turnSeat: number): PublicTableState {
  return { ...tableState(), hand: { handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: w(3), betToMatch: w(2), turn: { seat: turnSeat, seq: 1, legal: { fold: true, check: false, call: w(2), raiseMin: w(4), raiseMax: w(100) }, deadlineMs: Date.now() + 30_000 } } };
}

describe("the column's title", () => {
  it.each([
    ["my turn", 0, "Your turn", "Queue for your turn"],
    ["another's turn", 1, "Queue for your turn", "Your turn"],
  ])("on %s", (_name, seat, shown, absent) => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 1400 } as DOMRect);
    render(<ActionArea state={spot(seat)} mySeat={0} nowMs={Date.now()} hint="" explain onAct={() => undefined} />);
    const column = screen.getByTestId("queue-column");
    expect(column.getAttribute("aria-label")).toBe("Your turn queue");
    expect(column.firstElementChild!.textContent).toBe(shown);
    expect(column.firstElementChild!.textContent).not.toBe(absent);
  });
});

const won: HandResultView = {
  handId: "4", voided: false, board: [0, 1, 2, 3, 4], rake: "0", uncalled: "0",
  seats: [{ seat: 0, bot: false, username: "Ada", folded: false, hole: [5, 6], committed: w(2), payout: w(400) }],
  pots: [{ amount: w(400), winners: [{ seat: 0, amount: w(400) }] }],
};

describe("the winner's line on a phone held sideways", () => {
  it.each(["short", "port"] as const)("drops the hand's words whole (%s)", (layoutName) => {
    render(<Stage state={{ ...tableState(), hand: null }} result={won} mySeat={null} hole={null} commitment={null} canSit={false} settings={DEFAULT_SETTINGS} layoutName={layoutName} nowMs={0} onSit={vi.fn()} tracker={emptyTracker()} />);
    expect(screen.getByTestId("result-line").textContent).toMatch(/^Ada wins 400([.]00)?$/);
  });

  it("keeps them on a wide screen", () => {
    render(<Stage state={{ ...tableState(), hand: null }} result={won} mySeat={null} hole={null} commitment={null} canSit={false} settings={DEFAULT_SETTINGS} layoutName="land" nowMs={0} onSit={vi.fn()} tracker={emptyTracker()} />);
    expect(screen.getByTestId("result-line").textContent).toMatch(/^Ada wins 400([.]00)? with /);
  });
});

describe("the bar's three press targets on an upright phone", () => {
  it("lets each term's own words win over the link's press area", () => {
    const module = readFileSync(join(process.cwd(), "src/components/table/Table.module.css"), "utf8");
    expect(module).toContain('.metaHead [data-term]::before { content: ""; position: absolute; inset: 0; z-index: 2; }');
  });
});

describe("the setting's helper text", () => {
  it("names the upright phone's ? button", () => {
    render(<SettingsPanel settings={DEFAULT_SETTINGS} onChange={() => undefined} wallets={[]} activeRdns={null} onChooseWallet={() => undefined} />);
    expect(screen.getByText("At your turn, a line says what the buttons do; on an upright phone, a ? button opens it. Sideways phones show neither. Hide tips turns this off; turn it back on here.")).toBeTruthy();
  });
});

describe("the practice table's props", () => {
  const panels = { cashier: <p>money</p>, receipt: <p>cards</p>, settings: <p>felt</p>, help: <p>exits</p> };
  const drawer = (label?: string) => render(<Drawer open tab="help" onTab={() => undefined} onClose={() => undefined} panels={panels} label={label} />);

  it("names the drawer as before unless told another name", () => {
    drawer();
    expect(screen.getByTestId("table-drawer").getAttribute("aria-label")).toBe("Cashier, chat, receipt, votes, settings and help");
    cleanup();
    drawer("Settings and help");
    expect(screen.getByTestId("table-drawer").getAttribute("aria-label")).toBe("Settings and help");
  });

  const stage = (turnSeat: number, practice?: boolean) =>
    render(<Stage state={spot(turnSeat)} mySeat={0} hole={{ handId: "9", seat: 0, cards: [1, 2], salt: "0x" }} commitment={null} result={null} canSit={false} settings={DEFAULT_SETTINGS} layoutName="land" nowMs={Date.now()} onSit={() => undefined} practice={practice} />);

  it("ties the YOUR TURN chip to the countdown by default", () => {
    stage(0);
    expect(screen.getByTestId("hero-turn").textContent).toMatch(/^YOUR TURN\S+/);
    expect(screen.getByTestId("hero-clock")).toBeTruthy();
  });

  it("shows the chip without a countdown at a practice table, on the viewer's turn only", () => {
    stage(0, true);
    expect(screen.getByTestId("hero-turn").textContent).toBe("YOUR TURN");
    expect(screen.queryByTestId("hero-clock")).toBeNull();
    cleanup();
    stage(1, true);
    expect(screen.queryByTestId("hero-turn")).toBeNull();
  });

  it("opens a term without asking for the page it links to", () => {
    render(<Term id="pot-odds">Pot odds</Term>);
    fireEvent.click(screen.getByRole("button", { name: "Pot odds" }));
    const more = screen.getByRole("link", { name: "More (opens in a new tab)" });
    expect(more.getAttribute("href")).toBe("/learn#pot-odds");
    expect(more.hasAttribute("data-next-link")).toBe(false);
  });
});
