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
    expect(actions).toHaveLength(1);
    for (const action of actions) {
      const target = document.querySelector(action.getAttribute("href") ?? "");
      expect(target?.contains(screen.getByTestId("get-started"))).toBe(true);
    }
  });
});

describe("what the landing says", () => {
  it("has a headline, one line, one brass button beside two quiet ones and the row of facts, in this order", () => {
    render(<Landing />);
    expect(screen.getByRole("heading", { name: HEADLINE })).toBeTruthy();
    const link = screen.getByRole("link", { name: "What the operator can do" });
    expect(link.getAttribute("href")).toBe("/how-a-hand-is-checked");
    const line = link.closest("p") as HTMLElement;
    expect(line.textContent).toBe("Free no-limit hold'em, played with test chips. The contract ranks the hands and pays the pot of every hand that settles. What the operator can do");
    const seat = screen.getByRole("link", { name: "Take a seat" });
    const practice = screen.getByRole("link", { name: "Try a practice hand" });
    const how = screen.getByRole("link", { name: "How it works" });
    expect([seat, practice, how].map((a) => a.getAttribute("href"))).toEqual(["#tables", "/practice", "/about"]);
    expect([seat, practice, how].map((a) => a.className)).toEqual(["btn", "btn btn-secondary", "btn btn-secondary"]);
    const facts = screen.getByRole("list", { name: "Before you play" });
    for (const [before, after] of [
      [screen.getByRole("heading", { name: HEADLINE }), line],
      [line, screen.getByRole("link", { name: "Take a seat" })],
      [how, facts],
    ] as const) {
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("states three facts, never folded, each a link to its home", () => {
    render(<Landing />);
    const facts = within(screen.getByRole("list", { name: "Before you play" })).getAllByRole("link");
    expect(facts.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Test chips are free and have no value.", "/about#chips"],
      ["The operator can see live cards in v1.", "/about#trust"],
      ["The contracts are not audited.", "/about#trust"],
    ]);
    expect(screen.getByTestId("landing").querySelector("details")).toBeNull();
  });

  it("draws an icon beside each fact, hidden from assistive technology, so the link names stay the sentences", () => {
    render(<Landing />);
    const list = within(screen.getByRole("list", { name: "Before you play" }));
    for (const name of ["Test chips are free and have no value.", "The operator can see live cards in v1.", "The contracts are not audited."]) {
      const icons = list.getByRole("link", { name }).querySelectorAll("svg");
      expect(icons).toHaveLength(1);
      expect(icons[0]?.getAttribute("aria-hidden")).toBe("true");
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
