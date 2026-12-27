import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { botActs, frame, heroActs, newPractice, startHand, type PracticeState } from "../../lib/practice";
import { setDisplayChain, showsChips } from "../../lib/unit";
import { PracticeTable } from "./PracticeTable";

const SEED = 7;
/** Longer than any computer player thinks. */
const BOT_WAIT_MS = 1_600;
const BANNED = /\b(chain|contract|verify|operator|tel|provably|trustless|gasless)\b/i;

// Each test draws the whole table through a hand or more. Alone that takes up to 1.5 s; with every test file of the
// workspace running beside it, one took 5.3 s and hit the default limit (2026-12-25). No test here waits on real time.
vi.setConfig({ testTimeout: 20_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  localStorage.setItem("tp-table-settings", JSON.stringify({ motion: "off", afterHand: "ask", autoTopUp: true }));
  window.history.replaceState(null, "", `/practice?seed=${SEED}`);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setDisplayChain(null);
});

const tick = (ms = BOT_WAIT_MS): void => void act(() => void vi.advanceTimersByTime(ms));
const nextButton = (): HTMLElement | null => screen.queryByRole("button", { name: "Next hand" });
const passive = (): HTMLElement | null => screen.queryByTestId("act-check") ?? screen.queryByTestId("act-call");

/** Checks or calls until the hand is over, looking at the page after every step. */
function playOut(look: () => void = () => undefined): void {
  for (let i = 0; i < 80 && nextButton() === null; i++) {
    look();
    const button = passive();
    if (button) fireEvent.click(button);
    else tick();
  }
  look();
  expect(nextButton()).not.toBeNull();
}

function untilMyTurn(): void {
  for (let i = 0; i < 40 && passive() === null && nextButton() === null; i++) tick();
}

/** Everything a reader or a screen reader is given: the text, and the names and descriptions held in attributes. */
function words(): string {
  const named = [...document.body.querySelectorAll("[aria-label], [title], [placeholder], [alt]")];
  const attributes = named.flatMap((el) => ["aria-label", "title", "placeholder", "alt"].map((a) => el.getAttribute(a) ?? ""));
  const text: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) text.push(node.textContent ?? "");
  return [...text, ...attributes].join(" | ").replace(/TelcoinPoker|TELCOINPOKER/g, "");
}

describe("the practice table", () => {
  it("says what it is and deals the first hand without a press", () => {
    render(<PracticeTable />);
    expect(screen.getByRole("heading", { level: 1, name: "Practice table" })).toBeTruthy();
    expect(screen.getByText("Nothing is at stake. You play three computer players.")).toBeTruthy();
    expect(screen.getByTestId("own-hole").querySelectorAll("[data-card]")).toHaveLength(2);
    expect(showsChips()).toBe(true);
    expect(screen.queryByTestId("commitment-unknown")).toBeNull();
    for (const seat of [2, 4]) {
      const empty = screen.getByTestId(`seat-${seat}`);
      expect(within(empty).getByRole("img", { name: `Seat ${seat + 1}, empty` })).toBeTruthy();
      expect(empty.querySelector("button, a, [tabindex]")).toBeNull();
    }
  });

  it("has no clock on the visitor's turn, and explains the buttons", () => {
    render(<PracticeTable />);
    untilMyTurn();
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Your turn");
    expect(screen.getByTestId("turn-hint-text").textContent).toMatch(/Fold gives up this hand\.|^Check is free: no need to fold\./);
    expect(screen.queryByTestId("clock-bar")).toBeNull();
    expect(screen.queryByTestId("hero-clock")).toBeNull();
    tick(120_000);
    expect(passive()).not.toBeNull();
    expect(screen.getByTestId("turn-hint-text").textContent).not.toMatch(/time/i);
  });

  it("keeps the result until Next hand is pressed, then deals the next hand", () => {
    render(<PracticeTable />);
    playOut();
    expect(screen.getByTestId("result-line").textContent).toMatch(/win|split/);
    expect(screen.queryByText("Next hand starts shortly")).toBeNull();
    const before = screen.getByTestId("board").innerHTML;
    tick(120_000);
    expect(screen.getByTestId("board").innerHTML).toBe(before);
    fireEvent.click(nextButton()!);
    expect(nextButton()).toBeNull();
    expect(screen.queryByTestId("result-line")).toBeNull();
    expect(screen.getByTestId("own-hole")).toBeTruthy();
  });

  it.each(["Enter", "n"])("deals the next hand on the %s key, but not from a field or with a modifier", (key) => {
    render(<PracticeTable />);
    playOut();
    const field = document.body.appendChild(document.createElement("input"));
    fireEvent.keyDown(field, { key });
    fireEvent.keyDown(document.body, { key, ctrlKey: true });
    expect(nextButton()).not.toBeNull();
    fireEvent.keyDown(document.body, { key });
    expect(nextButton()).toBeNull();
    field.remove();
  });

  it("shows the N key on Next hand and keeps the focus on the table after the press", () => {
    render(<PracticeTable />);
    playOut();
    const next = nextButton()!;
    expect(next.querySelector(".tp-key")?.textContent).toBe("N");
    next.focus();
    fireEvent.click(next);
    expect(document.activeElement).toBe(screen.getByTestId("table-main"));
  });

  it("says under the result why the hand went as it did", () => {
    render(<PracticeTable />);
    const seen: string[] = [];
    for (let hand = 0; hand < 6; hand++) {
      playOut();
      const why = screen.queryByTestId("why-won");
      if (why) seen.push(why.textContent ?? "");
      expect(words()).not.toMatch(BANNED);
      fireEvent.click(nextButton()!);
      expect(screen.queryByTestId("why-won")).toBeNull();
    }
    expect(seen.length).toBeGreaterThan(0);
  });

  const pressNext = (target: Element): void => {
    for (const key of ["n", "Enter"]) fireEvent.keyDown(target, { key });
  };

  it("ignores N and Enter while the phone menu is open, and with the focus inside it", () => {
    render(<PracticeTable />);
    playOut();
    const menu = screen.getByRole("button", { name: "Menu" });
    fireEvent.click(menu);
    pressNext(document.body);
    pressNext(menu);
    expect(nextButton()).not.toBeNull();
    fireEvent.click(menu);
    pressNext(screen.getByRole("button", { name: "Settings" }));
    expect(nextButton()).not.toBeNull();
    pressNext(document.body);
    expect(nextButton()).toBeNull();
  });

  it("ignores N and Enter while the drawer is open, and with the focus inside it", () => {
    render(<PracticeTable />);
    playOut();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    tick(100);
    pressNext(document.body);
    pressNext(screen.getByTestId("table-drawer"));
    expect(nextButton()).not.toBeNull();
    fireEvent.click(screen.getByTestId("drawer-close"));
    tick(100);
    pressNext(screen.getByTestId("table-drawer"));
    expect(nextButton()).not.toBeNull();
    pressNext(document.body);
    expect(nextButton()).toBeNull();
  });

  it("announces a result in the table's two places only, and why it went so once", () => {
    render(<PracticeTable />);
    const RESULT = /(wins?|won|split) [\d,]+/;
    let explained = 0;
    for (let hand = 0; hand < 6; hand++) {
      playOut();
      const regions = [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')];
      const telling = regions.filter((el) => RESULT.test(el.textContent ?? ""));
      // The felt's result line and the action band's summary are the real table's own.
      expect(telling.map((el) => el.getAttribute("data-testid") ?? el.firstElementChild?.getAttribute("data-testid"))).toEqual(["result-line", "hand-summary"]);
      const why = screen.queryByTestId("why-won")?.textContent;
      if (why) {
        explained += 1;
        expect(regions.filter((el) => el.textContent?.includes(why))).toHaveLength(1);
      }
      fireEvent.click(nextButton()!);
    }
    expect(explained).toBeGreaterThan(0);
  });

  it.each([
    ["on a desktop, to the bar's Hand ranks button", false, "Hand ranks"],
    ["on a phone, to the Menu button", true, "Menu"],
  ])("gives the focus back %s when the hand's name has gone", (_name, phone, target) => {
    vi.stubGlobal("matchMedia", () => ({ matches: phone, addEventListener: () => undefined, removeEventListener: () => undefined }));
    render(<PracticeTable />);
    for (let i = 0; i < 40 && screen.queryByTestId("own-hand-name") === null; i++) {
      const button = passive();
      if (button) fireEvent.click(button);
      else tick();
    }
    const name = screen.getByTestId("own-hand-name");
    name.focus();
    fireEvent.click(name);
    tick(100);
    playOut();
    fireEvent.click(nextButton()!);
    expect(name.isConnected).toBe(false);
    fireEvent.click(screen.getByTestId("drawer-close"));
    tick(100);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: target }));
  });

  it("invites to a table after the third finished hand, until dismissed", () => {
    render(<PracticeTable />);
    const invite = (): HTMLElement | null => screen.queryByText("Ready for a table with other players?");
    for (const hand of [1, 2]) {
      playOut();
      expect(invite(), `hand ${hand}`).toBeNull();
      fireEvent.click(nextButton()!);
    }
    playOut();
    expect(invite()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(invite()).toBeNull();
    fireEvent.click(nextButton()!);
    playOut();
    expect(invite()).toBeNull();
  });

  it("shows none of the words of a real table, over whole hands, the hand list and the settings", () => {
    render(<PracticeTable />);
    const look = (): void => expect(words()).not.toMatch(BANNED);
    for (let hand = 0; hand < 3; hand++) {
      playOut(look);
      fireEvent.click(nextButton()!);
    }
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    tick(100);
    look();
    fireEvent.click(screen.getByRole("button", { name: "Hand ranks" }));
    tick(100);
    look();
  });

  it("opens the hand list and the settings, without the settings that do nothing here", () => {
    render(<PracticeTable />);
    const drawer = (): HTMLElement => screen.getByTestId("table-drawer");
    expect(drawer().getAttribute("data-open")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Hand ranks" }));
    tick(100);
    expect(drawer().getAttribute("data-open")).toBe("true");
    expect(screen.getByTestId("hand-ranks").querySelector("details")?.open).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    tick(100);
    expect(screen.getByRole("group", { name: "Felt" })).toBeTruthy();
    for (const name of ["My cards after a hand", "Auto top up", "Keep the screen on while I am seated"]) expect(screen.queryByRole("group", { name })).toBeNull();
    expect(screen.queryByTestId("drawer-tab-cashier")).toBeNull();
    expect(screen.queryByTestId("drawer-tab-receipt")).toBeNull();
  });

  it("links home, to the rules in a new tab and to the tables", () => {
    render(<PracticeTable />);
    const rules = screen.getByRole("link", { name: "How to play (opens in a new tab)" });
    expect([rules.getAttribute("href"), rules.getAttribute("target"), rules.getAttribute("rel")]).toEqual(["/learn", "_blank", "noopener"]);
    expect(screen.getByRole("link", { name: "Take a seat" }).getAttribute("href")).toBe("/#tables");
    for (const home of screen.getAllByRole("link", { name: "TelcoinPoker home" })) expect(home.getAttribute("href")).toBe("/");
  });

  it("opens a menu for the rest of the bar, and Escape closes it", () => {
    render(<PracticeTable />);
    const menu = screen.getByRole("button", { name: "Menu" });
    fireEvent.click(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
  });
});

/** Puts in everything at every turn. The page's presses below do the same. */
function shoveHand(state: PracticeState): PracticeState {
  let next = startHand(state);
  while (next.hand !== null && next.hand.result === null) {
    const turn = frame(next).turn;
    if (turn === null) next = botActs(next);
    else if (turn.legal.raiseMax !== null) next = heroActs(next, { action: 3, amount: BigInt(turn.legal.raiseMax) });
    else next = heroActs(next, turn.legal.call === null ? { action: 1, amount: 0n } : { action: 2, amount: 0n });
  }
  return next;
}

/** The first seed whose first hand takes all the visitor's chips when they shove. */
function bustingSeed(): number {
  for (let seed = 1; seed < 500; seed++) {
    const after = startHand(shoveHand(newPractice(seed)));
    if (after.refilled.includes(0)) return seed;
  }
  throw new Error("no seed busts the visitor");
}

describe("the refill line", () => {
  it("says who got more chips, politely", () => {
    window.history.replaceState(null, "", `/practice?seed=${bustingSeed()}`);
    render(<PracticeTable />);
    const line = screen.getByTestId("refill-line");
    expect(line.getAttribute("role")).toBe("status");
    expect(line.textContent).toBe("");
    for (let i = 0; i < 80 && nextButton() === null; i++) {
      const raise = screen.queryByTestId("act-raise");
      if (raise) {
        fireEvent.change(screen.getByRole("slider", { name: "Raise size" }), { target: { value: screen.getByRole("slider", { name: "Raise size" }).getAttribute("max") } });
        fireEvent.click(raise);
        if (raise.getAttribute("data-confirm") === "true") fireEvent.click(raise);
      } else if (passive()) fireEvent.click(passive()!);
      else tick();
    }
    fireEvent.click(nextButton()!);
    expect(screen.getByTestId("refill-line").textContent).toContain("You ran out of chips and got 10,000 more.");
  });
});
