import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TRUST_FACTS } from "../components/table/Banners";
import { PROJECT_URL } from "../lib/site";
import AboutPage from "./about/page";
import TermsPage from "./terms/page";

afterEach(cleanup);
const text = (): string => document.body.textContent ?? "";

describe("/about", () => {
  it("says it is a testnet room, that test TEL is worth nothing, and the trust facts word for word", () => {
    render(<AboutPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(text()).toContain("Adiri testnet");
    expect(text()).toMatch(/no value/);
    for (const fact of TRUST_FACTS) expect(text()).toContain(fact);
    expect(text()).toContain("The contracts are not audited.");
  });

  it("explains the house bots and the test-TEL claim", () => {
    render(<AboutPage />);
    expect(text()).toMatch(/house bots/i);
    expect(text()).toMatch(/operator runs them/i);
    expect(text()).toMatch(/labeled/);
    expect(text()).toMatch(/claim test TEL once/i);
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
