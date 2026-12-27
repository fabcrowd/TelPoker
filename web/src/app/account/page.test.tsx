import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { visibleText } from "../../components/account/visibleText.testing";
import { ApiError } from "../../lib/api";
import WelcomePage from "../welcome/page";
import AccountPage from "./page";

const redirect = vi.hoisted(() =>
  vi.fn((path: string): never => {
    throw new Error(`redirect:${path}`);
  }),
);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), redirect }));
vi.mock("next/headers", () => ({ cookies: async () => ({ toString: () => "tp_session=abc" }), headers: async () => new Headers() }));
vi.mock("../../lib/network", () => ({ loadDisplayUnit: async () => undefined }));

const stats = { hands: 0, netWei: "0", bb100: null, vpip: null, pfr: null, threeBet: null, cbet: null, wtsd: null, wsd: null, wwsf: null, af: null };
const profile = { username: "night_owl", country: "NL", memberSince: "2026-12-20T00:00:00.000Z", bot: false, showOnLeaderboards: true };
const signedIn = { address: "0x0000000000000000000000000000000000000001", profile };
const NO_STATS_LINE = "No statistics are shown for this account.";

type Answer = () => Response;
const ok = (data: unknown): Answer => () => new Response(JSON.stringify({ success: true, data }));
const fail = (status: number, code: string): Answer => () =>
  new Response(JSON.stringify({ success: false, error: { code, message: code } }), { status });
const timeout: Answer = () => {
  throw new DOMException("timed out", "TimeoutError");
};

function api(me: Answer, player: Answer = ok({ player: profile, stats })): void {
  vi.stubGlobal("fetch", async (url: string) => (url.endsWith("/api/me") ? me() : player()));
}

const accountPage = () => AccountPage({ searchParams: Promise.resolve({}) });

beforeEach(() => {
  redirect.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each([
  ["the account page", accountPage],
  ["the welcome page", () => WelcomePage()],
])("%s when it asks who is signed in", (_name, page) => {
  it.each<[string, Answer, string]>([
    ["a timeout", timeout, "NETWORK"],
    ["a 429", fail(429, "RATE_LIMITED"), "RATE_LIMITED"],
    ["a 500", fail(500, "INTERNAL"), "INTERNAL"],
  ])("throws on %s and does not send the visitor to sign in", async (_case, me, code) => {
    api(me);
    const error = await page().catch((thrown: unknown) => thrown);
    expect(redirect).not.toHaveBeenCalled();
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe(code);
  });

  it("sends a signed-out visitor to sign in", async () => {
    api(fail(401, "UNAUTHENTICATED"));
    await expect(page()).rejects.toThrow("redirect:/login");
  });
});

describe("the welcome page keeps the page to return to", () => {
  const welcome = (next: string | undefined) => WelcomePage({ searchParams: Promise.resolve(next === undefined ? {} : { next }) });

  it.each<[string | undefined, string, string]>([
    ["/table/3", "/login?next=%2Ftable%2F3", "/table/3"],
    ["//evil.example", "/login", "/"],
    [undefined, "/login", "/"],
  ])("with next %s", async (next, signedOut, finished) => {
    api(fail(401, "UNAUTHENTICATED"));
    await expect(welcome(next)).rejects.toThrow(new Error(`redirect:${signedOut}`));
    api(ok(signedIn));
    await expect(welcome(next)).rejects.toThrow(new Error(`redirect:${finished}`));
  });
});

describe("the account page of a signed-in player", () => {
  it("shows the wallet, the settings and the statistics", async () => {
    api(ok(signedIn));
    render(await accountPage());
    expect(screen.getByTestId("account-address").textContent).toBe(signedIn.address);
    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Your stats" })).toBeTruthy();
    expect(screen.queryByText(NO_STATS_LINE)).toBeNull();
  });

  it("keeps the wallet address, the username and the settings outside the one fold, which explains the numbers", async () => {
    api(ok(signedIn));
    const { container } = render(await accountPage());
    const folds = container.querySelectorAll("details");
    expect(folds).toHaveLength(1);
    expect(folds[0]?.querySelector("summary")?.textContent).toBe("What these numbers mean");
    expect(folds[0]?.open).toBe(false);
    for (const id of ["account-address", "account-heading", "sign-out", "show-on-leaderboards", "stat-netWei"]) {
      expect(screen.getByTestId(id).closest("details"), id).toBeNull();
    }
    expect(visibleText(container)).toContain(signedIn.address);
    expect(visibleText(container)).not.toContain("Share of hands");
    expect(folds[0]?.textContent).toContain("Share of showdowns the player won.");
  });

  it("still opens, with a line for the statistics, when the public profile answers not found", async () => {
    api(ok(signedIn), fail(404, "NOT_FOUND"));
    render(await accountPage());
    expect(screen.getByTestId("account-heading").textContent).toBe("night_owl");
    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(screen.getByTestId("sign-out")).toBeTruthy();
    expect(screen.getByText(NO_STATS_LINE)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Your stats" })).toBeNull();
    expect(screen.queryByRole("link", { name: "All time" })).toBeNull();
    // The link would lead to the not-found page.
    expect(screen.queryByRole("link", { name: "View your public profile" })).toBeNull();
  });

  it("throws on any other failure of the public profile", async () => {
    api(ok(signedIn), fail(500, "INTERNAL"));
    await expect(accountPage()).rejects.toMatchObject({ code: "INTERNAL", status: 500 });
  });
});
