import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { LegalView } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionBar, ALL_IN_CONFIRM_MS } from "./ActionBar";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const T = 10n ** 18n;
const w = (n: number): string => (BigInt(n) * T).toString();
const legal = (o: Partial<LegalView> = {}): LegalView => ({ fold: true, check: false, call: w(400), raiseMin: w(800), raiseMax: w(9700), ...o });
const facing = { pot: 1850n * T, betToMatch: 400n * T, street: 1, smallBlind: 50n * T, bigBlind: 100n * T };
const free = { ...facing, betToMatch: 0n };
const freeLegal = legal({ check: true, call: null, raiseMin: w(100) });

const field = (): HTMLInputElement => screen.getByTestId("act-raise-amount") as HTMLInputElement;
const raiseText = (): string => screen.getByTestId("act-raise").textContent ?? "";
const key = (k: string, o: object = {}, target: Element | Window = window): boolean => fireEvent.keyDown(target, { key: k, ...o });

describe("the raise button's words", () => {
  it("shows the raise over the bet as a share of the pot after the call", () => {
    render(<ActionBar legal={legal()} onAct={vi.fn()} {...facing} />);
    fireEvent.change(field(), { target: { value: "1525" } });
    expect(raiseText()).toContain("Raise to");
    expect(raiseText()).toContain("50% of pot");
  });

  it("says Bet when no bet is open on the street", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={freeLegal} onAct={onAct} {...free} />);
    expect(raiseText()).toMatch(/^Bet/);
    expect(raiseText()).not.toContain("Raise");
    fireEvent.click(screen.getByTestId("act-raise"));
    expect(onAct).toHaveBeenCalledWith(3, 100n * T);
    expect(screen.getByTestId("act-pending").textContent).toBe("Bet 100.00 sent, waiting for the chain");
  });
});

describe("the hotkey listener", () => {
  it("is added once however often the bar renders, and calls the latest handler", () => {
    const added = vi.spyOn(window, "addEventListener");
    const first = vi.fn();
    const last = vi.fn();
    const { rerender } = render(<ActionBar legal={legal()} onAct={first} {...facing} />);
    for (let i = 0; i < 5; i++) rerender(<ActionBar legal={legal()} onAct={() => {}} {...facing} />);
    rerender(<ActionBar legal={legal()} onAct={last} {...facing} />);
    expect(added.mock.calls.filter(([type]) => type === "keydown")).toHaveLength(1);
    key("c");
    expect(first).not.toHaveBeenCalled();
    expect(last).toHaveBeenCalledWith(2, 0n);
  });
});

describe("hotkeys", () => {
  it("1 to 6 press the presets in order", () => {
    render(<ActionBar legal={legal()} onAct={vi.fn()} {...facing} />);
    key("3");
    expect(field().value).toBe("1525");
    expect(screen.getByTestId("act-preset-2").className).toContain("on");
    key("6");
    expect(field().value).toBe("9700");
    key("7");
    expect(field().value).toBe("9700");
  });

  it("plus and minus nudge by one big blind and stay inside the legal range", () => {
    render(<ActionBar legal={legal()} onAct={vi.fn()} {...facing} />);
    key("+");
    expect(field().value).toBe("900");
    key("-");
    key("-");
    expect(field().value).toBe("800");
    key("+", {}, field());
    expect(field().value).toBe("900");
  });

  it("Enter in the raise field confirms the raise; other keys typed there do not act", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={legal()} onAct={onAct} {...facing} />);
    for (const k of ["f", "c", "3"]) key(k, {}, field());
    expect(onAct).not.toHaveBeenCalled();
    expect(field().value).toBe("800");
    key("Enter", {}, field());
    expect(onAct).toHaveBeenCalledWith(3, 800n * T);
  });

  it("R moves to the raise field without typing the letter into it", () => {
    render(<ActionBar legal={legal()} onAct={vi.fn()} {...facing} />);
    expect(key("r")).toBe(false);
    expect(document.activeElement).toBe(field());
  });

  it("ignores a held key and keys pressed in another text field, but works from the slider", () => {
    const onAct = vi.fn();
    render(
      <>
        <input data-testid="chat" />
        <div data-hotkeys="off">
          <button type="button">Send</button>
        </div>
        <ActionBar legal={legal()} onAct={onAct} {...facing} />
      </>,
    );
    key("f", { repeat: true });
    for (const k of ["f", "c", "Enter"]) key(k, {}, screen.getByTestId("chat"));
    key("3", {}, screen.getByTestId("chat"));
    for (const k of ["f", "c", "3"]) key(k, {}, screen.getByRole("button", { name: "Send" }));
    expect(onAct).not.toHaveBeenCalled();
    expect(field().value).toBe("800");
    key("c", {}, screen.getByLabelText("Raise size"));
    expect(onAct).toHaveBeenCalledWith(2, 0n);
  });

  it("a held Enter on a focused button does not press it again", () => {
    render(<ActionBar legal={legal()} onAct={vi.fn()} {...facing} />);
    expect(key("Enter", { repeat: true }, screen.getByTestId("act-raise"))).toBe(false);
    expect(key("Enter", {}, screen.getByTestId("act-raise"))).toBe(true);
  });
});

describe("the controls name their keys", () => {
  const nudge = (which: "less" | "more"): HTMLElement => screen.getByRole("button", { name: `One big blind ${which}` });
  const named = (el: HTMLElement): (string | null)[] => [el.getAttribute("aria-keyshortcuts"), el.getAttribute("title")];

  it("on Fold, Call, the raise field and the nudges", () => {
    render(<ActionBar legal={legal()} onAct={vi.fn()} {...facing} />);
    expect(named(screen.getByTestId("act-fold"))).toEqual(["F", "Key F"]);
    expect(named(screen.getByTestId("act-call"))).toEqual(["C", "Key C"]);
    expect(named(field())).toEqual(["R", "Key R, then Enter to send"]);
    expect(named(nudge("less"))).toEqual(["-", "Key -"]);
    expect(named(nudge("more"))).toEqual(["+", "Key +"]);
  });

  it("on Check, and on Fold anyway, whose keys still check and fold", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={freeLegal} onAct={onAct} {...free} />);
    expect(named(screen.getByTestId("act-check"))).toEqual(["C", "Key C"]);
    key("f");
    expect(screen.getByTestId("act-fold").textContent).toContain("Fold anyway");
    expect(named(screen.getByTestId("act-fold"))).toEqual(["F", "Key F"]);
    expect(named(screen.getByTestId("act-check"))).toEqual(["C", "Key C"]);
    key("f");
    expect(onAct.mock.calls).toEqual([[0, 0n]]);
  });

  it("not on a button that is disabled while a press is pending", () => {
    render(<ActionBar legal={legal()} onAct={vi.fn()} {...facing} />);
    fireEvent.click(screen.getByTestId("act-call"));
    for (const id of ["act-fold", "act-call"]) expect(named(screen.getByTestId(id))).toEqual([null, null]);
    // The raise field and the nudges still answer their keys, but Enter sends nothing while a press is pending.
    expect(named(field())).toEqual(["R", "Key R"]);
    expect(named(nudge("more"))).toEqual(["+", "Key +"]);
    key("+");
    expect(field().value).toBe("900");
  });

  it("nowhere in these while the table cannot hear a press, when the keys do nothing", () => {
    render(<ActionBar legal={legal()} onAct={vi.fn()} {...facing} blocked="Reconnecting." />);
    key("+");
    expect(key("r")).toBe(true);
    expect(field().value).toBe("800");
    for (const el of [screen.getByTestId("act-fold"), screen.getByTestId("act-call"), field(), nudge("less"), nudge("more")]) expect(named(el)).toEqual([null, null]);
  });
});

describe("folding when a check is free", () => {
  it("asks Check instead? in place; Check checks", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={freeLegal} onAct={onAct} {...free} />);
    fireEvent.click(screen.getByTestId("act-fold"));
    expect(onAct).not.toHaveBeenCalled();
    expect(screen.getByTestId("act-check").textContent).toContain("Check instead?");
    expect(screen.getByTestId("act-fold").textContent).toContain("Fold anyway");
    fireEvent.click(screen.getByTestId("act-check"));
    expect(onAct.mock.calls).toEqual([[1, 0n]]);
  });

  it("the second press folds, by key as well", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={freeLegal} onAct={onAct} {...free} />);
    key("f");
    expect(onAct).not.toHaveBeenCalled();
    key("f");
    expect(onAct.mock.calls).toEqual([[0, 0n]]);
  });

  it("folds at once when there is a bet to call", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={legal()} onAct={onAct} {...facing} />);
    fireEvent.click(screen.getByTestId("act-fold"));
    expect(onAct).toHaveBeenCalledWith(0, 0n);
  });
});

describe("the all-in confirmation", () => {
  const press = (): boolean => fireEvent.click(screen.getByTestId("act-raise"));

  it("needs a second press within the time limit", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={legal()} onAct={onAct} {...facing} />);
    key("6");
    press();
    expect(onAct).not.toHaveBeenCalled();
    expect(raiseText()).toContain("Confirm all-in");
    press();
    expect(onAct.mock.calls).toEqual([[3, 9700n * T]]);
  });

  it("lapses after the time limit, so a late press only asks again", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={legal()} onAct={onAct} {...facing} />);
    key("6");
    press();
    act(() => void vi.advanceTimersByTime(ALL_IN_CONFIRM_MS + 1));
    expect(raiseText()).not.toContain("Confirm all-in");
    press();
    expect(onAct).not.toHaveBeenCalled();
  });

  it("is dropped when the amount changes, and Enter pressed twice confirms", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={legal()} onAct={onAct} {...facing} />);
    key("6");
    press();
    key("-");
    expect(raiseText()).not.toContain("Confirm all-in");
    key("+");
    key("Enter", {}, field());
    expect(onAct).not.toHaveBeenCalled();
    key("Enter", {}, field());
    expect(onAct.mock.calls).toEqual([[3, 9700n * T]]);
  });
});

describe("a refusal that repeats", () => {
  it("ends the pending click each time, though the text is the same", () => {
    const bar = (seq: number, refusal: string | null) => <ActionBar legal={legal()} onAct={vi.fn()} {...facing} refusal={refusal} refusalSeq={seq} />;
    const { rerender } = render(bar(0, null));
    for (const seq of [1, 2, 3]) {
      fireEvent.click(screen.getByTestId("act-call"));
      expect(screen.getByTestId("action-bar").getAttribute("data-pending")).toBe("true");
      rerender(bar(seq, "The table refused that."));
      expect(screen.getByTestId("action-bar").getAttribute("data-pending")).toBe("false");
    }
  });
});

describe("the band's fixed parts", () => {
  it("keeps one status slot in place before, during and after a click, and for an error", () => {
    const { rerender } = render(<ActionBar legal={legal()} onAct={vi.fn()} {...facing} refusal={null} />);
    const bar = screen.getByTestId("action-bar");
    const slot = bar.querySelector(".tp-actstatus");
    expect(slot).not.toBeNull();
    const rows = bar.children.length;
    fireEvent.click(screen.getByTestId("act-call"));
    expect(slot?.contains(screen.getByTestId("act-pending"))).toBe(true);
    expect(bar.children.length).toBe(rows);
    rerender(<ActionBar legal={legal()} onAct={vi.fn()} {...facing} refusal="Not your turn." />);
    fireEvent.change(field(), { target: { value: "1" } });
    fireEvent.click(screen.getByTestId("act-raise"));
    expect(slot?.contains(screen.getByTestId("act-error"))).toBe(true);
    expect(bar.children.length).toBe(rows);
  });

  it("draws a thumb at the slider's position, after the range input so its focus ring can follow the input", () => {
    render(<ActionBar legal={legal()} onAct={vi.fn()} {...facing} />);
    const range = screen.getByLabelText("Raise size");
    const slider = range.parentElement as HTMLElement;
    expect(range.nextElementSibling?.className).toBe("thumb");
    expect(slider.style.getPropertyValue("--at")).toBe("0");
    key("6");
    expect(slider.style.getPropertyValue("--at")).toBe("1");
  });
});
