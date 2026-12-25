import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TRUST_FACTS } from "../components/table/Banners";
import { PROJECT_URL } from "../lib/site";
import AboutPage from "./about/page";
import TermsPage from "./terms/page";

afterEach(cleanup);
const text = (): string => document.body.textContent ?? "";

describe.each([
  ["/about", AboutPage],
  ["/terms", TermsPage],
])("%s", (_path, Page) => {
  it("lists every section under On this page, and each entry leads to its heading", () => {
    render(<Page />);
    const entries = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
    const headings = screen.getAllByRole("heading", { level: 2 });
    expect(entries.map((entry) => entry.textContent)).toEqual(headings.map((heading) => heading.textContent));
    expect(entries.map((entry) => entry.getAttribute("href"))).toEqual(headings.map((heading) => `#${heading.id}`));
    expect(new Set(headings.map((heading) => heading.id)).size).toBe(headings.length);
  });
});

describe("/about", () => {
  it("tells a hand as a sequence, and what happens if the server stops", () => {
    render(<AboutPage />);
    const steps = screen.getAllByRole("listitem").filter((item) => item.parentElement?.tagName === "OL");
    expect(steps.map((step) => within(step).getByRole("heading", { level: 3 }).textContent)).toEqual(["Buy in", "Open the hand", "Build the deck", "Bet", "Settle"]);
    // What to do about it is told in the Help answer and at the table; this page links there.
    expect(screen.getByRole("heading", { level: 3, name: "If the server stops during a hand" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "how to get your chips back" }).getAttribute("href")).toBe("/help#q-table-stops");
    expect(text()).not.toMatch(/void the hand/);
    expect(text()).toContain("10,000,000 chips = 1 test TEL");
    expect(text()).toContain("Chips are free, have no value and are not a currency.");
  });

  it("says it is a testnet room, that test TEL is worth nothing, and the trust facts word for word", () => {
    render(<AboutPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(text()).toContain("Adiri testnet");
    expect(text()).toMatch(/no value/);
    for (const fact of TRUST_FACTS) expect(text()).toContain(fact);
    expect(text()).toContain("The contracts are not audited.");
    // The brand guide's Voice: a trust fact is never restated in other words, here about the tables with bots.
    expect(text()).toContain("The operator can see live cards in v1. That holds at those tables as at any other.");
    expect(text()).not.toMatch(/operator's server can see/);
  });

  it("explains the house bots and links to how to get chips", () => {
    render(<AboutPage />);
    expect(text()).toMatch(/house bots/i);
    expect(text()).toMatch(/operator runs them/i);
    expect(text()).toMatch(/labeled/);
    expect(screen.getByRole("link", { name: "how to get chips" }).getAttribute("href")).toBe("/help#q-get-chips");
  });

  it("claims no fairness proof and names no contract address", () => {
    render(<AboutPage />);
    expect(text()).not.toMatch(/provably|trustless|licen[cs]ed|0x[0-9a-f]{6}/i);
  });
});

describe("/terms", () => {
  it("states the testnet terms and where to reach the project", () => {
    render(<TermsPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    for (const part of [/no real money/i, /without (any )?warranty/i, /redeploy/i, /unlawful/i, /18 or older/i, /not a gambling licen[cs]e/i, /not legal advice/i]) {
      expect(text()).toMatch(part);
    }
    expect(text()).toContain("This testnet site has no location check, no identity check, no deposit limits and no self-exclusion tool.");
    expect(screen.getByRole("link", { name: /GitHub/ }).getAttribute("href")).toBe(PROJECT_URL);
  });
});
