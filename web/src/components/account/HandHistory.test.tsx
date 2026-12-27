import type { MyHandView } from "@telcoinpoker/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDisplayChain } from "../../lib/unit";
import { HandHistory } from "./HandHistory";

const EXPLORER = "https://explorer.example/";
const TX = `0x${"aA1".repeat(21)}f`;

const hand = (over: Partial<MyHandView> = {}): MyHandView => ({
  handId: "2017:0xledger:1",
  handNumber: "1",
  tableId: "2017:0xledger:3",
  tableNumber: 3,
  endedAt: "2026-03-01T12:05:00.123Z",
  netWei: "1500000000000000000",
  bigBlindWei: "10",
  holeCards: [12, 25],
  board: [0, 13, 26],
  settleTxHash: TX,
  source: "chain",
  ...over,
});

const rows = () => within(screen.getByRole("list", { name: "Your hands" })).getAllByRole("listitem");
const show = (hands: MyHandView[], nextBefore: string | null = null) => render(<HandHistory hands={hands} nextBefore={nextBefore} explorerUrl={EXPLORER} />);

beforeEach(() => setDisplayChain(null));
afterEach(cleanup);

describe("the list of a player's hands", () => {
  it("shows the time, the table, the hand number and the cards of each hand, in the order given", () => {
    show([hand({ handNumber: "8", handId: "b" }), hand({ handNumber: "7", handId: "a" })]);
    const [first, second] = rows();
    expect(first?.textContent).toContain("Table 3");
    expect(first?.textContent).toContain("Hand 8");
    expect(second?.textContent).toContain("Hand 7");
    expect(first?.textContent).toContain("March 1, 2026");
    expect(first?.textContent).toContain("12:05 UTC");
    const cards = within(first as HTMLElement).getAllByRole("img").map((card) => card.getAttribute("aria-label"));
    expect(cards).toEqual(["ace of clubs", "ace of diamonds", "two of clubs", "two of diamonds", "two of hearts"]);
  });

  it("says the result with its sign and a word", () => {
    show([hand({ handId: "w" }), hand({ handId: "l", netWei: "-2000000000000000000" }), hand({ handId: "e", netWei: "0" })]);
    const [won, lost, even] = rows();
    expect(won?.textContent).toMatch(/Won\s*\+1\.50 TEL/);
    expect(lost?.textContent).toMatch(/Lost\s*−2\.00 TEL/);
    expect(even?.textContent).toMatch(/Even\s*0\.00 TEL/);
  });

  it("links a settled hand to its transaction, and shows no link without one", () => {
    show([hand({ handId: "a" }), hand({ handId: "b", settleTxHash: null })]);
    const [linked, bare] = rows();
    const link = within(linked as HTMLElement).getByRole("link", { name: /^View on explorer, hand \d+$/ });
    expect(link.textContent).toBe("View on explorer");
    expect(link.getAttribute("href")).toBe(`https://explorer.example/tx/${TX}`);
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(within(bare as HTMLElement).queryByRole("link")).toBeNull();
  });

  it.each(["0xaaa", `${TX}0`, `0x${"g".repeat(64)}`, `${TX}/../x`, ""])("shows no link for the malformed hash %j", (settleTxHash) => {
    show([hand({ settleTxHash })]);
    expect(screen.queryByRole("link", { name: /View on explorer/ })).toBeNull();
  });

  it("shows no link when the network has no explorer", () => {
    render(<HandHistory hands={[hand()]} nextBefore={null} explorerUrl={null} />);
    expect(screen.queryByRole("link", { name: /View on explorer/ })).toBeNull();
  });

  it("says so when the cards were not recorded", () => {
    show([hand({ holeCards: null, board: null, settleTxHash: null })]);
    expect(screen.getByText("Cards not recorded")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("says so when no board was dealt", () => {
    show([hand({ board: [] })]);
    expect(screen.getByText("No board dealt")).toBeTruthy();
    expect(screen.getAllByRole("img")).toHaveLength(2);
  });

  it("says when there are no hands, with a link to the lobby", () => {
    show([]);
    expect(screen.getByText("No hands yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to the lobby" }).getAttribute("href")).toBe("/#tables");
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("offers older hands only when there is a cursor", () => {
    show([hand()]);
    expect(screen.queryByRole("link", { name: "Show older hands" })).toBeNull();
    cleanup();
    show([hand()], "a b&c");
    expect(screen.getByRole("link", { name: "Show older hands" }).getAttribute("href")).toBe("/account/hands?before=a%20b%26c");
  });
});
