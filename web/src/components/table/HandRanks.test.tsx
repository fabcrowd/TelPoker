import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { handName } from "../../lib/table/handName";
import { HAND_RANKS, HandRanks } from "./HandRanks";
import styles from "./Table.module.css";

afterEach(cleanup);

const NAMES = ["Royal flush", "Straight flush", "Four of a kind", "Full house", "Flush", "Straight", "Three of a kind", "Two pair", "Pair", "High card"];
const CARDS = ["AKQJ10", "98765", "QQQQ4", "JJJ88", "K10752", "87654", "777K3", "AA66Q", "1010A84", "AJ963"];
const rows = (): HTMLElement[] => within(screen.getByTestId("hand-ranks")).getAllByRole("listitem");

describe("which hand wins", () => {
  it("lists the ten hand kinds, best first, with their example cards", () => {
    render(<HandRanks />);
    expect(screen.getByRole("heading", { level: 2, name: "Which hand wins" })).toBeTruthy();
    expect(rows().map((r) => r.querySelector("strong")?.textContent)).toEqual(NAMES);
    expect(rows().map((r) => r.querySelector("[data-cards]")?.textContent)).toEqual(CARDS);
  });

  it("shows examples that the engine ranks as their row's name", () => {
    expect(HAND_RANKS.map((r) => r.cards.length)).toEqual(NAMES.map(() => 5));
    expect(HAND_RANKS.map((r) => new Set(r.cards).size)).toEqual(NAMES.map(() => 5));
    expect(HAND_RANKS.map((r) => handName(r.cards))).toEqual(NAMES);
  });

  it("marks the row of the current hand and no other", () => {
    render(<HandRanks current="Two pair" />);
    const marked = rows().filter((r) => r.getAttribute("aria-current") === "true");
    expect(marked.map((r) => r.querySelector("strong")?.textContent)).toEqual(["Two pair"]);
    expect(screen.getAllByTestId("hand-ranks-current")).toHaveLength(1);
    expect(within(marked[0]!).getByTestId("hand-ranks-current").textContent).toBe("Your hand now");
  });

  it.each([null, "Pair of kings"])("marks no row for %s", (current) => {
    render(<HandRanks current={current} />);
    expect(rows().filter((r) => r.hasAttribute("aria-current"))).toEqual([]);
    expect(screen.queryByTestId("hand-ranks-current")).toBeNull();
  });

  it("draws no card of the table", () => {
    render(<HandRanks current="Flush" />);
    expect(screen.getByTestId("hand-ranks").querySelector("[data-card]")).toBeNull();
  });

  it("is a closed fold under its heading in the panel", () => {
    render(<HandRanks />);
    const details = screen.getByTestId("hand-ranks").querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.contains(screen.getByRole("heading", { name: "Which hand wins" }))).toBe(true);
    for (const row of rows()) expect(details.contains(row)).toBe(true);
  });

  it.each([
    ["panel", false, [styles.ranks, styles.ranksPanel, "tp-panel"]],
    ["plain", true, [styles.ranks]],
  ])("is unchanged without the size prop (%s)", (_name, plain, classes) => {
    render(<HandRanks plain={plain} />);
    const section = screen.getByTestId("hand-ranks");
    expect([...section.classList].sort()).toEqual([...classes].sort());
    expect(section.getAttribute("aria-label")).toBe("Which hand wins");
  });

  it("is set larger on a page of its own, with no heading or name of its own", () => {
    render(<HandRanks size="page" />);
    const section = screen.getByTestId("hand-ranks");
    expect(section.classList.contains(styles.ranksPage!)).toBe(true);
    expect(section.classList.contains("tp-panel")).toBe(false);
    expect(section.hasAttribute("aria-label")).toBe(false);
    expect(section.querySelector("details")).toBeNull();
    expect(screen.queryByRole("heading")).toBeNull();
    expect(rows()).toHaveLength(10);
  });

  it("draws no panel where it stands inside another block", () => {
    render(<HandRanks plain />);
    expect(screen.getByTestId("hand-ranks").querySelector("details")).toBeNull();
    expect(screen.getByTestId("hand-ranks").classList.contains("tp-panel")).toBe(false);
    expect(screen.queryByRole("heading")).toBeNull();
    expect(rows()).toHaveLength(10);
  });
});
