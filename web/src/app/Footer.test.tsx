import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PROJECT_URL } from "../lib/site";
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

  it("links to the leaderboard, the about and terms pages and the repository", () => {
    render(<Footer chainId={null} />);
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/leaderboard", "/about", "/terms", PROJECT_URL]);
  });

  it("carries the name as text", () => {
    render(<Footer chainId={null} />);
    expect(screen.getByRole("contentinfo").textContent).toContain("TelcoinPoker");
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
