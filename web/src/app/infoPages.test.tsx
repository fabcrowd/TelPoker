import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TRUST_FACTS } from "../components/table/Banners";
import { PROJECT_URL } from "../lib/site";
import AboutPage from "./about/page";
import HandCheckPage from "./how-a-hand-is-checked/page";
import TermsPage from "./terms/page";

afterEach(cleanup);
const text = (): string => document.body.textContent ?? "";

describe.each([
  ["/about", AboutPage],
  ["/terms", TermsPage],
  ["/how-a-hand-is-checked", HandCheckPage],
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

  it("gives the notice that MetaMask Connect's license asks for", () => {
    render(<AboutPage />);
    expect(text()).toContain("MetaMask Connect, © ConsenSys Software Inc.");
    expect(text()).toContain("under its non-commercial license.");
  });

  it("claims no fairness proof and names no contract address", () => {
    render(<AboutPage />);
    expect(text()).not.toMatch(/provably|trustless|licen[cs]ed|0x[0-9a-f]{6}/i);
  });

  it("says that wherever the operator controls a seat it can choose the deck, and links to how a hand is checked", () => {
    render(<AboutPage />);
    const link = screen.getByRole("link", { name: "choose the deck" });
    expect(link.getAttribute("href")).toBe("/how-a-hand-is-checked");
    expect(text()).toContain("Wherever it controls a seat, bot or not, it can choose the deck.");
  });
});

describe("/how-a-hand-is-checked", () => {
  const itemsUnder = (name: string): string[] =>
    within(screen.getByRole("region", { name }))
      .getAllByRole("listitem")
      .map((item) => item.textContent ?? "");

  it("has the four sections, and says the contracts are not audited", () => {
    render(<HandCheckPage />);
    expect(screen.getByRole("heading", { level: 1, name: "How a hand is checked" })).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "What the contract decides",
      "What the operator can do in this version",
      "What the operator cannot do",
      "Check a hand yourself",
    ]);
    expect(text()).toContain("The contracts are not audited.");
  });

  it("puts seeing the cards and stalling a hand first among what the operator can do", () => {
    render(<HandCheckPage />);
    const can = itemsUnder("What the operator can do in this version");
    expect(can[0]).toBe("See the cards during a hand, because it knows the seed that fixes the deck.");
    expect(can[1]).toContain("Stop or stall a hand before it settles, so it could drop a hand it does not like.");
    expect(can[1]).toContain("each open turn must first be timed out, which checks or folds that player");
    expect(can[1]).toContain(
      "It can also post a wrong card; the contract then voids the hand at settlement and every chip in it goes back, but the players have bet on cards that were not from the deck.",
    );
    expect(can[2]).toContain("Choose the deck in a hand where it controls a seat.");
    expect(can[2]).toContain("You cannot tell from the chain which seats are the operator's");
    expect(can[3]).toBe(
      "Serve this page. The page creates your seed and holds your session key. That key can move chips from your lobby balance to a table and sign your actions there, so a dishonest page could buy in and play your chips away, or make your seed predictable and so choose the deck. The key cannot withdraw to another wallet. It can also ask your wallet to sign any transaction, so read each wallet prompt.",
    );
    expect(can).toHaveLength(10);
  });

  it("states the limits of what the operator cannot do", () => {
    render(<HandCheckPage />);
    const cannot = itemsUnder("What the operator cannot do");
    expect(cannot).toHaveLength(4);
    expect(cannot[1]).toContain("as long as the page it serves creates your seed honestly. You cannot verify either from the chain today.");
    expect(cannot[2]).toContain("chips already bet stay in the pot");
    expect(cannot[3]).toContain("That does not keep your chips safe from a dishonest page, which can play them away at a table.");
  });

  it("describes the check in words, with a link to My hands, and no sample data or report button", () => {
    render(<HandCheckPage />);
    expect(screen.getByRole("link", { name: "My hands" }).getAttribute("href")).toBe("/account/hands");
    expect(text()).toContain("It does not check the betting, the payout or how the seeds were chosen.");
    expect(text()).toContain("A hand that was voided does not appear in My hands.");
    // The link's words in My hands.
    expect(text()).toContain("View on explorer");
    expect(text()).not.toContain("View on chain");
    expect(text()).not.toMatch(/provably|trustless|licen[cs]ed|0x[0-9a-f]{4}|sample data|report a hand|something looks wrong/i);
    expect(screen.queryByRole("button")).toBeNull();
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
