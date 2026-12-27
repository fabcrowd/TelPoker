import { ADIRI_PRESET_ENV, type MyAccount } from "@telcoinpoker/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ serverApi: vi.fn(), getMe: vi.fn() }));
vi.mock("../../lib/server-api", () => mocks);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

import HomePage from "../../app/page";
import { ApiError } from "../../lib/api";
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

  it.each([PLAYER, { ...PLAYER, profile: null }])("stands above the lobby for a signed-in player too, and asks for no sign-in", async (me) => {
    await showHome(me, ADIRI_CHAIN_ID);
    const landing = screen.getByTestId("landing");
    expect(within(landing).getByRole("link", { name: "Take a seat" }).getAttribute("href")).toBe("#tables");
    expect(landing.textContent).not.toMatch(/sign in/i);
    expect(screen.queryByTestId("get-started")).toBeNull();
    expect(screen.getByRole("heading", { name: "Cash games" }).tagName).toBe("H2");
  });

  it("scrolls to the table list once a visitor on / has signed in", async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    mocks.serverApi.mockImplementation(async (path: string) => (path === "/tables" ? { data: [] } : { data: { chainId: ADIRI_CHAIN_ID } }));
    mocks.getMe.mockResolvedValue(null);
    const view = render(await HomePage());
    expect(scrolled).toEqual([]);
    mocks.getMe.mockResolvedValue(PLAYER);
    view.rerender(await HomePage());
    expect(scrolled.map((e) => e.id)).toEqual(["tables"]);
    expect(document.activeElement?.id).toBe("tables");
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

  it("leaves the lobby's title as the only h1 for another chain", async () => {
    await showHome(null, OTHER_CHAIN_ID);
    expect(h1s()).toEqual(["Cash games"]);
  });

  it("leads its primary action to the part of the page that holds the steps", async () => {
    await showHome(null, ADIRI_CHAIN_ID);
    const actions = within(screen.getByTestId("landing")).getAllByRole("link", { name: "Take a seat" });
    expect(actions).toHaveLength(1);
    for (const action of actions) {
      const target = document.querySelector(action.getAttribute("href") ?? "");
      expect(target?.contains(screen.getByTestId("get-started"))).toBe(true);
    }
  });
});

describe("what the landing says", () => {
  it("has a headline, one line, one brass button beside one quiet one, in this order", () => {
    render(<Landing />);
    expect(screen.getByRole("heading", { name: HEADLINE })).toBeTruthy();
    const line = screen.getByText("Free no-limit hold'em, played with test chips.");
    const seat = screen.getByRole("link", { name: "Take a seat" });
    const practice = screen.getByRole("link", { name: "Try a practice hand" });
    expect(screen.getAllByRole("link")).toEqual([seat, practice]);
    expect([seat, practice].map((a) => a.getAttribute("href"))).toEqual(["#tables", "/practice"]);
    expect([seat, practice].map((a) => a.className)).toEqual(["btn", "btn btn-secondary"]);
    for (const [before, after] of [
      [screen.getByRole("heading", { name: HEADLINE }), line],
      [line, screen.getByRole("link", { name: "Take a seat" })],
    ] as const) {
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  // The footer, the common questions, About and Terms state them.
  it("has no panel of facts", () => {
    render(<Landing />);
    expect(screen.queryByRole("list", { name: "Before you play" })).toBeNull();
    for (const fact of ["Test chips are free and have no value.", "The operator can see live cards in v1.", "The contracts are not audited."]) {
      expect(text()).not.toContain(fact);
    }
  });

  it("has no explaining section any more", () => {
    render(<Landing />);
    for (const name of ["How a hand lives on the chain", "What you should know before you trust it", "What it costs to try"]) {
      expect(screen.queryByRole("heading", { name })).toBeNull();
    }
    expect(screen.getAllByRole("heading")).toHaveLength(1);
  });

  it("uses none of the phrases that claim more than v1 does", () => {
    render(<Landing />);
    expect(text()).not.toMatch(/provably fair|provably|trustless|gasless|instant|cannot see|real money|licen[cs]ed/i);
  });
});
