import { ADIRI_PRESET_ENV, type MyAccount } from "@telcoinpoker/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ serverApi: vi.fn(), getMe: vi.fn() }));
vi.mock("../../lib/server-api", () => mocks);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

import HomePage from "../../app/page";
import { ApiError } from "../../lib/api";
import { PROJECT_URL } from "../../lib/site";
import { Landing } from "./Landing";

const ADIRI_CHAIN_ID = Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID);
const OTHER_CHAIN_ID = ADIRI_CHAIN_ID + 1;
const PLAYER: MyAccount = {
  address: "0x0000000000000000000000000000000000000001",
  profile: { username: "river_fox", country: "NL", memberSince: "2026-12-20T00:00:00.000Z", showOnLeaderboards: true, bot: false },
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: true, data: [] })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function showHome(me: MyAccount | null, chainId: number | null): Promise<void> {
  mocks.getMe.mockResolvedValue(me);
  mocks.serverApi.mockImplementation(async (path: string) => {
    if (path === "/tables") return { data: [] };
    if (chainId === null) throw new ApiError("NOT_FOUND", "off", 404);
    return { data: { chainId } };
  });
  render(await HomePage());
}
const HEADLINE = "Poker where every bet is on a public chain";
const h1s = (): (string | null)[] => screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent);
const text = (): string => document.body.textContent ?? "";

describe("the landing on /", () => {
  it.each([null, ADIRI_CHAIN_ID])("stands above the lobby for a visitor (chain %s), and the steps are there", async (chainId) => {
    await showHome(null, chainId);
    const landing = screen.getByTestId("landing");
    const lobby = screen.getByTestId("lobby-content");
    expect(landing.compareDocumentPosition(lobby) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("get-started")).toBeTruthy();
  });

  it.each([PLAYER, { ...PLAYER, profile: null }])("is not there for a signed-in player", async (me) => {
    await showHome(me, ADIRI_CHAIN_ID);
    expect(screen.queryByTestId("landing")).toBeNull();
    expect(screen.getByTestId("lobby-content")).toBeTruthy();
  });

  it("is not there when the tables play on another chain, where its testnet words would be wrong", async () => {
    await showHome(null, OTHER_CHAIN_ID);
    expect(screen.queryByTestId("landing")).toBeNull();
  });

  it("opens the page's headings with its headline as the only h1, and the lobby's title is an h2", async () => {
    await showHome(null, ADIRI_CHAIN_ID);
    expect(screen.getAllByRole("heading")[0]?.textContent).toBe(HEADLINE);
    expect(h1s()).toEqual([HEADLINE]);
    expect(screen.getByRole("heading", { name: "Cash games" }).tagName).toBe("H2");
  });

  it.each([
    ["a signed-in player", PLAYER, ADIRI_CHAIN_ID],
    ["another chain", null, OTHER_CHAIN_ID],
  ])("leaves the lobby's title as the only h1 for %s", async (_who, me, chainId) => {
    await showHome(me, chainId);
    expect(h1s()).toEqual(["Cash games"]);
  });

  it("leads its primary action to the part of the page that holds the steps", async () => {
    await showHome(null, ADIRI_CHAIN_ID);
    const actions = within(screen.getByTestId("landing")).getAllByRole("link", { name: "Take a seat" });
    expect(actions).toHaveLength(2);
    for (const action of actions) {
      const target = document.querySelector(action.getAttribute("href") ?? "");
      expect(target?.contains(screen.getByTestId("get-started"))).toBe(true);
    }
  });
});

describe("what the landing says", () => {
  it("names the product, the testnet and the way to learn more", () => {
    render(<Landing />);
    expect(screen.getByRole("heading", { name: HEADLINE })).toBeTruthy();
    expect(text()).toContain("The contract, not the operator, decides who wins each hand. This is a testnet: the chips are free and have no value.");
    expect(screen.getByRole("link", { name: "How it works" }).getAttribute("href")).toBe("/about");
    expect(screen.getByRole("link", { name: "Read the contracts on GitHub" }).getAttribute("href")).toBe(PROJECT_URL);
  });

  it("says what trying costs, and that this site sends the chips itself", () => {
    render(<Landing />);
    const cost = screen.getByRole("region", { name: "What it costs to try" }).textContent;
    expect(cost).toContain("Nothing. You need a wallet, and test chips are free.");
    expect(cost).toContain("This site sends them to your wallet: sign in and press Claim. You need no TEL of your own and no faucet.");
    expect(cost).toContain("Test chips cannot be bought here or cashed out for money.");
  });

  it("states the trust facts word for word", () => {
    render(<Landing />);
    const facts = within(screen.getByRole("region", { name: "What you should know before you trust it" })).getAllByRole("listitem");
    expect(facts.map((li) => li.textContent)).toEqual([
      "The operator can see live cards in v1.",
      "Every card becomes public after the hand settles.",
      "We never sell TEL.",
      "The session key moves TEL only between your lobby balance and tables.",
      "The contracts are not audited.",
    ]);
  });

  it("uses none of the phrases that claim more than v1 does", () => {
    render(<Landing />);
    expect(text()).not.toMatch(/provably fair|provably|trustless|gasless|instant|cannot see|real money|licen[cs]ed/i);
  });
});
