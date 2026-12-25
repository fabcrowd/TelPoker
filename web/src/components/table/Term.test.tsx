import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { BarStatus } from "./BarStatus";
import { Term } from "./Term";
import { TERMS } from "./terms";
import { TopBar } from "./TopBar";

afterEach(cleanup);

const trigger = (): HTMLButtonElement => screen.getByRole("button", { name: "Pot odds" }) as HTMLButtonElement;
const panel = (): HTMLElement => document.getElementById(trigger().getAttribute("aria-controls")!)!;
const open = (): boolean => trigger().getAttribute("aria-expanded") === "true";
const show = () =>
  render(
    <>
      <Term id="pot-odds">Pot odds</Term>
      <button type="button">elsewhere</button>
    </>,
  );

describe("a term explained where it is met", () => {
  it("is a native button, so Enter and Space press it, and it starts closed and empty", () => {
    show();
    expect(trigger().tagName).toBe("BUTTON");
    expect(trigger().type).toBe("button");
    expect(open()).toBe(false);
    expect(panel().hidden).toBe(true);
    expect(panel().textContent).toBe("");
  });

  it("opens on a press with a link to the page, and closes on a second press", () => {
    show();
    fireEvent.click(trigger());
    expect(open()).toBe(true);
    expect(panel().hidden).toBe(false);
    expect(panel().textContent).toContain(TERMS["pot-odds"]);
    expect(screen.getByRole("link", { name: "More (opens in a new tab)" }).getAttribute("href")).toBe("/learn#pot-odds");
    expect(screen.getByRole("link", { name: "More (opens in a new tab)" }).getAttribute("rel")).toBe("noopener");
    fireEvent.click(trigger());
    expect(open()).toBe(false);
  });

  it("closes on Escape and gives the focus back", () => {
    show();
    fireEvent.click(trigger());
    screen.getByRole("link", { name: "More (opens in a new tab)" }).focus();
    fireEvent.keyDown(screen.getByRole("link", { name: "More (opens in a new tab)" }), { key: "Escape" });
    expect(open()).toBe(false);
    expect(document.activeElement).toBe(trigger());
  });

  it("stays while the focus moves inside it, and closes when the focus leaves", () => {
    show();
    fireEvent.click(trigger());
    fireEvent.focusOut(trigger(), { relatedTarget: screen.getByRole("link", { name: "More (opens in a new tab)" }) });
    expect(open()).toBe(true);
    fireEvent.focusOut(screen.getByRole("link", { name: "More (opens in a new tab)" }), { relatedTarget: screen.getByRole("button", { name: "elsewhere" }) });
    expect(open()).toBe(false);
  });

  it("keeps every explanation to 20 words", () => {
    for (const words of Object.values(TERMS)) expect(words.split(/\s+/).length).toBeLessThanOrEqual(20);
  });
});

describe("the terms of the table's bar", () => {
  const E = 10n ** 18n;

  it("explains the key chip and the lobby balance without changing their words", () => {
    render(<BarStatus lobby={5n * E} decision="ready" keyExpiry={BigInt(6 * 86400 + 100)} nowSeconds={0} />);
    const chip = screen.getByTestId("key-chip");
    expect(chip.textContent).toBe("Key 6d");
    fireEvent.click(chip.querySelector("button")!);
    expect(chip.textContent).toContain(TERMS["session-key"]);
    const balance = screen.getByTestId("topbar-lobby-balance");
    fireEvent.click(balance.querySelector("button")!);
    expect(balance.textContent).toContain(TERMS["lobby-balance"]);
  });

  it("explains the blinds and the hand fee without changing the subtitle line", () => {
    const state = tableState();
    render(<TopBar tableId={1} lobby={null} state={{ ...state, rules: { ...state.rules, handFee: "10000000000000" } }} seated={false} drawerOpen={false} onToggleDrawer={() => undefined} onLeave={() => undefined} />);
    expect(screen.getByTestId("hand-fee").textContent).toBe("Hand fee 0.00001 TEL per hand");
    expect(screen.getByRole("button", { name: "Hand fee" })).toBeTruthy();
    const blinds = screen.getByRole("button", { name: /^\S+ \/ \S+ / });
    fireEvent.click(blinds);
    expect(screen.getByRole("link", { name: "More (opens in a new tab)" }).getAttribute("href")).toBe("/learn#blinds");
  });
});
