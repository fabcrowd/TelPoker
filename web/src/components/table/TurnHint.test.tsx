import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { LegalView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { ActionArea } from "./ActionArea";
import { TurnHint, type TurnHintProps } from "./TurnHint";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const E = 10n ** 18n;
const w = (n: number): string => (BigInt(n) * E).toString();
const amount = (wei: bigint): string => String(wei / E);

const legal = (patch: Partial<LegalView> = {}): LegalView => ({ fold: true, check: false, call: w(100), raiseMin: w(200), raiseMax: w(500), ...patch });
const props = (patch: Partial<TurnHintProps> = {}): TurnHintProps => ({ legal: legal(), stack: 500n * E, betToMatch: 100n * E, amount, enabled: true, timeLow: false, onHide: () => undefined, ...patch });
const text = (): string | undefined => screen.queryByTestId("turn-hint-text")?.textContent ?? undefined;

describe("the hint on my turn", () => {
  it.each([
    ["facing a bet", {}, "Call puts in 100 to stay in. Raise bets more. Fold gives up this hand."],
    ["facing a bet with no raise left", { legal: legal({ raiseMin: null, raiseMax: null }) }, "Call puts in 100 to stay in. Fold gives up this hand."],
    ["free to check, nothing bet", { legal: legal({ check: true, call: null }), betToMatch: 0n }, "Check is free: no need to fold. Bet puts chips in the pot."],
    ["free to check as the big blind", { legal: legal({ check: true, call: null }) }, "Check is free: no need to fold. Raise puts more chips in the pot."],
    ["only all-in possible", { legal: legal({ raiseMin: null, raiseMax: null }), stack: 100n * E }, "Call puts in your whole stack, 100. Fold gives up this hand."],
    ["time nearly up, a bet to face", { timeLow: true }, "If time runs out, you fold. Two timed-out hands in a row remove you from your seat."],
    ["time nearly up, free to check", { timeLow: true, legal: legal({ check: true, call: null }) }, "If time runs out, you check. Two timed-out hands in a row remove you from your seat."],
  ])("%s", (_name, patch, expected) => {
    render(<TurnHint {...props(patch as Partial<TurnHintProps>)} />);
    expect(text()).toBe(expected);
  });

  it("is nothing when the setting is off", () => {
    const { container } = render(<TurnHint {...props({ enabled: false })} />);
    expect(container.innerHTML).toBe("");
  });

  it("has a Hide tips button", () => {
    const onHide = vi.fn();
    render(<TurnHint {...props({ onHide })} />);
    fireEvent.click(screen.getByRole("button", { name: "Hide tips" }));
    expect(onHide).toHaveBeenCalledTimes(1);
  });
});

function spot(turnSeat: number): PublicTableState {
  const s = tableState();
  return {
    ...s,
    hand: { handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: w(3), betToMatch: w(2), turn: { seat: turnSeat, seq: 1, legal: { fold: true, check: false, call: w(2), raiseMin: w(4), raiseMax: w(100) }, deadlineMs: Date.now() + 30000 } },
  };
}

const area = (turnSeat: number, explain: boolean, onHideTips: () => void = () => undefined) => <ActionArea state={spot(turnSeat)} mySeat={0} nowMs={Date.now()} hint="" explain={explain} onHideTips={onHideTips} onAct={() => undefined} />;

describe("the hint in the action area", () => {
  it("shows on my turn only, and only with the setting on", () => {
    const { rerender } = render(area(0, true));
    expect(text()).toMatch(/^Call puts in .+ to stay in\. Raise bets more\. Fold gives up this hand\.$/);
    rerender(area(1, true));
    expect(text()).toBeUndefined();
    rerender(area(0, false));
    expect(text()).toBeUndefined();
  });

  it("changes to the timeout line when less than a third of the clock is left", () => {
    vi.useFakeTimers();
    const view = area(0, true);
    render(view);
    expect(text()).toMatch(/^Call puts in/);
    act(() => void vi.advanceTimersByTime(20_100));
    expect(text()).toMatch(/^If time runs out, you fold\./);
  });

  it("hands Hide tips up", () => {
    const onHide = vi.fn();
    render(area(0, true, onHide));
    fireEvent.click(screen.getByRole("button", { name: "Hide tips" }));
    expect(onHide).toHaveBeenCalledTimes(1);
  });

  it("replaces 'It is your turn.' in the desktop column", () => {
    vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 1400 } as DOMRect);
    const { rerender } = render(area(0, true));
    expect(screen.getByTestId("queue-column").textContent).toContain("Call puts in");
    expect(screen.getByTestId("queue-column").textContent).not.toContain("It is your turn.");
    rerender(area(0, false));
    expect(screen.getByTestId("queue-column").textContent).toContain("It is your turn.");
    rect.mockRestore();
    vi.unstubAllGlobals();
  });
});

/** Enter as a browser gives it: the key, and on a button its click. */
function pressEnter(): void {
  const at = document.activeElement as HTMLElement;
  fireEvent.keyDown(at, { key: "Enter" });
  if (at instanceof HTMLButtonElement) fireEvent.click(at);
  fireEvent.keyUp(at, { key: "Enter" });
}

describe("the focus after Hide tips", () => {
  it.each([
    ["the bar's line", 1024],
    ["the desktop column", 1400],
  ])("never lands on a button that acts (%s)", (_where, width) => {
    vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width } as DOMRect);
    const onAct = vi.fn();
    const state = spot(0);
    const view = (explain: boolean, hide: () => void) => <ActionArea state={state} mySeat={0} nowMs={Date.now()} hint="" explain={explain} onHideTips={hide} onAct={onAct} />;
    let hidden = false;
    const { rerender } = render(view(true, () => (hidden = true)));
    screen.getByRole("button", { name: "Hide tips" }).focus();
    pressEnter();
    expect(hidden).toBe(true);
    rerender(view(false, () => undefined));
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Your actions" }));
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
    pressEnter();
    pressEnter();
    fireEvent.keyDown(document.activeElement!, { key: " " });
    fireEvent.keyUp(document.activeElement!, { key: " " });
    expect(onAct).not.toHaveBeenCalled();
    rect.mockRestore();
    vi.unstubAllGlobals();
  });
});
