import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_DATA_TEXT } from "../../../components/SampleDataBanner";
import HandsPage from "./page";

const redirect = vi.hoisted(() =>
  vi.fn((path: string): never => {
    throw new Error(`redirect:${path}`);
  }),
);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), redirect }));
vi.mock("next/headers", () => ({ cookies: async () => ({ toString: () => "tp_session=abc" }), headers: async () => new Headers() }));
vi.mock("../../../lib/network", () => ({ getTableChainId: async () => 2017 }));

const profile = { username: "night_owl", country: "NL", memberSince: "2026-12-20T00:00:00.000Z", bot: false, showOnLeaderboards: true };
const signedIn = { address: "0x0000000000000000000000000000000000000001", profile };
const hand = {
  handId: "2017:0xledger:1",
  handNumber: "1",
  tableId: "2017:0xledger:3",
  tableNumber: 3,
  endedAt: "2026-03-01T12:00:00.123Z",
  netWei: "-5",
  bigBlindWei: "10",
  holeCards: [12, 25],
  board: [0, 13, 26],
  settleTxHash: `0x${"a".repeat(64)}`,
  source: "chain",
};

let asked: string[] = [];
function api({ me = signedIn as unknown, hands = [hand] as unknown[], status = 200 } = {}): void {
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    if (url.endsWith("/api/me")) {
      return me === null
        ? new Response(JSON.stringify({ success: false, error: { code: "UNAUTHENTICATED", message: "no" } }), { status: 401 })
        : new Response(JSON.stringify({ success: true, data: me }));
    }
    return status === 200
      ? new Response(JSON.stringify({ success: true, data: hands, meta: { nextBefore: "next" } }))
      : new Response(JSON.stringify({ success: false, error: { code: "INTERNAL", message: "no" } }), { status });
  });
}
const page = (query: Record<string, string> = {}) => HandsPage({ searchParams: Promise.resolve(query) });

beforeEach(() => {
  asked = [];
  redirect.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the page My hands", () => {
  it("sends a signed-out visitor to sign in", async () => {
    api({ me: null });
    await expect(page()).rejects.toThrow("redirect:/login");
  });

  it("sends a player without a profile to the welcome page", async () => {
    api({ me: { ...signedIn, profile: null } });
    await expect(page()).rejects.toThrow("redirect:/welcome");
  });

  it("shows the title, the account tabs and the hands, with the network's explorer", async () => {
    api();
    render(await page());
    expect(screen.getByRole("heading", { level: 1, name: "My hands" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "My hands" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Account" }).getAttribute("href")).toBe("/account");
    expect(screen.getByRole("link", { name: /^View on explorer, hand \d+$/ }).getAttribute("href")).toMatch(/^https:\/\/.+\/tx\/0xa{64}$/);
    expect(screen.getByRole("link", { name: "Show older hands" }).getAttribute("href")).toBe("/account/hands?before=next");
    expect(asked.some((url) => url.endsWith("/api/me/hands"))).toBe(true);
    expect(screen.queryByText(SAMPLE_DATA_TEXT)).toBeNull();
  });

  it("asks for the hands before the cursor of the address", async () => {
    api();
    await page({ before: "a b" });
    expect(asked.some((url) => url.endsWith("/api/me/hands?before=a%20b"))).toBe(true);
  });

  it("marks sample data when a listed hand is seeded", async () => {
    api({ hands: [hand, { ...hand, handId: "s", source: "seed" }] });
    render(await page());
    expect(screen.getByText(SAMPLE_DATA_TEXT)).toBeTruthy();
  });

  it("goes back to the first page when the API refuses the cursor", async () => {
    api({ status: 400 });
    await expect(page({ before: "junk" })).rejects.toThrow(/^redirect:\/account\/hands$/);
  });

  it("does not redirect the first page to itself on a 400", async () => {
    api({ status: 400 });
    await expect(page()).rejects.toMatchObject({ status: 400 });
    expect(redirect).not.toHaveBeenCalled();
  });

  it("throws on a failure, for the error page", async () => {
    api({ status: 500 });
    await expect(page()).rejects.toMatchObject({ code: "INTERNAL", status: 500 });
  });
});
