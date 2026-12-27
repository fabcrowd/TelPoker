import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { COMMUNITY_URL, PROJECT_URL } from "../lib/site";
import { Footer } from "./Footer";

afterEach(cleanup);

describe("Footer", () => {
  it("names the test network when the table service runs on Adiri", () => {
    render(<Footer chainId={2017} />);
    expect(screen.getByTestId("footer-network").textContent).toBe("Adiri testnet. Test TEL has no value.");
  });

  it.each([null, 731, 31337])("says nothing about the network for chain %s", (chainId) => {
    render(<Footer chainId={chainId} />);
    expect(screen.queryByTestId("footer-network")).toBeNull();
    expect(screen.getByRole("contentinfo").textContent).not.toMatch(/testnet|no value/i);
  });

  it("lists its links in three columns", () => {
    render(<Footer chainId={null} />);
    const column = (name: string): [string | null, string | null][] =>
      within(screen.getByRole("list", { name }))
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]);
    expect(column("Play")).toEqual([
      ["Cash games", "/#tables"],
      ["Leaderboard", "/leaderboard"],
      ["Practice table", "/practice"],
      ["How to play", "/learn"],
    ]);
    expect(column("Help")).toEqual([
      ["Common questions", "/help#questions"],
      ["Check my setup", "/help#setup"],
      ["How it works", "/about"],
      ["How a hand is checked", "/how-a-hand-is-checked"],
      ["Telegram group", COMMUNITY_URL],
    ]);
    expect(column("Project")).toEqual([
      ["Terms", "/terms"],
      ["GitHub", PROJECT_URL],
    ]);
    expect(screen.getAllByRole("link")).toHaveLength(11);
  });

  it("names the site's own Telegram group and no other", () => {
    expect(COMMUNITY_URL).toBe("https://t.me/telcoinpoker");
  });

  // jsdom does no layout, so the rules themselves are read; e2e/site-layout.spec.ts measures the page.
  it("keeps the three columns side by side at every width, with 44 px tap areas on a phone", () => {
    const css = readFileSync(join(__dirname, "Footer.module.css"), "utf8");
    expect(css).not.toContain("grid-template-columns");
    expect(css).not.toMatch(/\.links \{[^}]*(flex-direction: column|flex-wrap: wrap)/);
    const phone = css.slice(css.indexOf("@media (max-width: 700px)"));
    expect(phone).toMatch(/\.links a \{[^}]*height: 44px/);
    expect(css.slice(0, css.indexOf("@media"))).toMatch(/\.links a \{[^}]*height: 28px/);
  });

  it("keeps the three trust facts and the testnet line word for word", () => {
    render(<Footer chainId={2017} />);
    expect(screen.getByRole("contentinfo").textContent).toContain("The operator can see live cards in v1. Every card becomes public after the hand settles. We never sell TEL.Adiri testnet. Test TEL has no value.");
  });

  it("carries the name as text, and no slogan", () => {
    render(<Footer chainId={null} />);
    expect(screen.getByRole("contentinfo").textContent).toContain("TelcoinPoker");
    expect(screen.getByRole("contentinfo").textContent).not.toMatch(/public chain/i);
  });

  it("states the trust facts and claims nothing the product cannot back", () => {
    render(<Footer chainId={2017} />);
    const text = screen.getByRole("contentinfo").textContent ?? "";
    expect(text).toContain("The operator can see live cards in v1.");
    expect(text).toContain("Every card becomes public after the hand settles.");
    expect(text).toContain("We never sell TEL.");
    expect(text).not.toMatch(/licen[cs]e|18\+|regulat|provably|trustless/i);
  });
});
