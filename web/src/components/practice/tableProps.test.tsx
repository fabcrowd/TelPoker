// The `practice` prop of the real table's parts: what each says without it is pinned here, so a real table never changes.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { ActionArea } from "../table/ActionArea";
import { ActionBar } from "../table/ActionBar";
import { SettingsPanel } from "../table/SettingsPanel";
import { Stage } from "../table/Stage";

beforeEach(() => vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const E = 10n ** 18n;
const w = (n: number): string => (BigInt(n) * E).toString();
const legal = { fold: true, check: false, call: w(2), raiseMin: w(4), raiseMax: w(100) };

function spot(turnSeat: number): PublicTableState {
  return { ...tableState(), hand: { handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: w(3), betToMatch: w(2), turn: { seat: turnSeat, seq: 1, legal, deadlineMs: Date.now() + 30_000 } } };
}

describe("Stage", () => {
  const stage = (practice?: boolean) =>
    render(<Stage state={spot(0)} mySeat={0} hole={{ handId: "9", seat: 0, cards: [1, 2], salt: "0x" }} commitment={null} result={null} canSit={false} settings={DEFAULT_SETTINGS} layoutName="land" nowMs={Date.now()} onSit={() => undefined} practice={practice} />);

  it("checks the cards and counts the turn down by default", () => {
    stage();
    expect(screen.getByTestId("commitment-unknown").textContent).toBe("Checking chain...");
    expect(screen.getByTestId("hero-clock")).toBeTruthy();
  });

  it("does neither at a practice table", () => {
    stage(true);
    expect(screen.queryByTestId("commitment-unknown")).toBeNull();
    expect(screen.queryByTestId("hero-clock")).toBeNull();
    expect(screen.getByTestId("own-hole").hasAttribute("data-check")).toBe(false);
  });
});

describe("ActionArea", () => {
  const area = (turnSeat: number, practice?: boolean, resultShowing = false) =>
    render(<ActionArea state={resultShowing ? { ...spot(turnSeat), hand: { ...spot(turnSeat).hand!, turn: null, stage: "settling" } } : spot(turnSeat)} mySeat={0} nowMs={Date.now()} hint="" resultShowing={resultShowing} explain practice={practice} onAct={() => undefined} />);

  it("shows the clock by default", () => {
    area(0);
    expect(screen.getByTestId("clock-bar")).toBeTruthy();
    expect(screen.getByTestId("turn-indicator").textContent).toMatch(/to act \(you\), \d+s left$/);
  });

  it("shows no clock at a practice table", () => {
    area(0, true);
    expect(screen.queryByTestId("clock-bar")).toBeNull();
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Your turn");
    expect(screen.getByTestId("turn-hint-text").textContent).toMatch(/^Call puts in/);
  });

  it("names another player's turn without a time at a practice table", () => {
    area(1, true);
    expect(screen.getByTestId("turn-indicator").textContent).toMatch(/to act$/);
  });

  it("promises the next hand by default only", () => {
    area(0, undefined, true);
    expect(screen.getByText("Next hand starts shortly")).toBeTruthy();
    cleanup();
    area(0, true, true);
    expect(screen.queryByText("Next hand starts shortly")).toBeNull();
  });
});

describe("ActionArea with a queued action", () => {
  /** Queues check or fold while another player acts, then passes the turn over. The send stays open, so its lock stays on the page. */
  const queued = (practice?: boolean) => {
    const onAct = vi.fn(() => new Promise<boolean>(() => undefined));
    const area = (turnSeat: number) => <ActionArea state={spot(turnSeat)} mySeat={0} nowMs={Date.now()} hint="" practice={practice} onAct={onAct} />;
    const view = render(area(1));
    fireEvent.click(screen.getByTestId("pre-checkfold"));
    view.rerender(area(0));
    expect(onAct).toHaveBeenCalledWith(0, 0n, { handId: "9", seq: 1 }, true);
  };

  it("says by default that it waits for the chain", () => {
    queued();
    expect(screen.getByTestId("act-pending").textContent).toBe("Fold sent (queued), waiting for the chain");
  });

  it("says nothing of the chain at a practice table", () => {
    queued(true);
    expect(screen.getByTestId("action-band").textContent).not.toMatch(/waiting for the chain|queued\)/);
  });
});

describe("ActionBar", () => {
  const press = (practice?: boolean) => {
    const onAct = vi.fn(() => new Promise<boolean>(() => undefined));
    render(<ActionBar legal={legal} onAct={onAct} practice={practice} />);
    fireEvent.click(screen.getByTestId("act-call"));
    return onAct;
  };

  it("says it waits for the chain by default", () => {
    press();
    expect(screen.getByTestId("act-pending").textContent).toMatch(/sent, waiting for the chain/);
  });

  it("says nothing of a wait at a practice table, and sends the same move", () => {
    const onAct = press(true);
    expect(screen.queryByTestId("act-pending")).toBeNull();
    expect(onAct).toHaveBeenCalledWith(2, 0n);
    expect((screen.getByTestId("act-call") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("SettingsPanel", () => {
  const panel = (practice?: boolean) => render(<SettingsPanel settings={DEFAULT_SETTINGS} onChange={() => undefined} wallets={[]} activeRdns={null} onChooseWallet={() => undefined} autoTopUpOffered practice={practice} />);

  it("has the rows of a real table by default", () => {
    panel();
    expect(screen.getByRole("group", { name: "My cards after a hand" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Auto top up" })).toBeTruthy();
  });

  it("leaves them out at a practice table", () => {
    panel(true);
    expect(screen.queryByRole("group", { name: "My cards after a hand" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Auto top up" })).toBeNull();
    expect(screen.getByRole("group", { name: "Explain my options" })).toBeTruthy();
  });
});
