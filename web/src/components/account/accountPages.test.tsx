import { cleanup, render, screen } from "@testing-library/react";
import { notFound, redirect } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "../../app/login/page";
import PlayerPage from "../../app/players/[username]/page";
import TableRoute from "../../app/table/[id]/page";
import { getMe, getMeIfKnown, serverApi } from "../../lib/server-api";
import { visibleText } from "./visibleText.testing";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
vi.mock("../../lib/server-api", () => ({ getMe: vi.fn(), getMeIfKnown: vi.fn(), serverApi: vi.fn() }));
vi.mock("../../lib/network", () => ({ getTableChainId: async () => null, loadDisplayUnit: async () => undefined }));
vi.mock("../onboarding/GetStarted", () => ({ GetStarted: () => <div data-testid="get-started" /> }));

const stats = { hands: 0, netWei: "0", bb100: null, vpip: null, pfr: null, threeBet: null, cbet: null, wtsd: null, wsd: null, wwsf: null, af: null };
const BOT_LINE = "A house bot: a program the operator runs.";

async function renderPlayer(bot: boolean): Promise<void> {
  vi.mocked(serverApi).mockResolvedValue({
    data: { player: { username: "night_owl", country: "NL", memberSince: "2026-12-20T00:00:00.000Z", bot }, stats },
  } as never);
  render(await PlayerPage({ params: Promise.resolve({ username: "night_owl" }), searchParams: Promise.resolve({}) }));
}

beforeEach(() => {
  vi.mocked(getMe).mockResolvedValue(null as never);
});
afterEach(cleanup);

describe("the sign-in page for a player who is signed in", () => {
  it.each([
    ["/table/3", { username: "bob" }, "/table/3"],
    ["/table/3", null, "/welcome?next=%2Ftable%2F3"],
    ["//evil.example", { username: "bob" }, "/"],
    [undefined, { username: "bob" }, "/"],
    [undefined, null, "/welcome"],
  ])("with next %s and profile %j goes to %s", async (next, profile, to) => {
    vi.mocked(getMe).mockResolvedValue({ profile } as never);
    await LoginPage({ searchParams: Promise.resolve(next === undefined ? {} : { next }) });
    expect(redirect).toHaveBeenLastCalledWith(to);
  });
});

describe("the sign-in page", () => {
  it("shows the action, then the steps for a newcomer, then what signing in does, folded", async () => {
    const { container } = render(await LoginPage());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Sign in");
    const button = screen.getByTestId("login-button");
    const steps = screen.getByTestId("get-started");
    const fold = screen.getByText("What signing in does").closest("details") as HTMLDetailsElement;
    // The steps tell a visitor to "use the sign-in button above", so the button comes first.
    expect(button.compareDocumentPosition(steps) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(steps.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fold.open).toBe(false);
    expect(button.closest("details")).toBeNull();
    expect(visibleText(container)).toBe("Sign in Sign in with your wallet What signing in does");
  });

  it("keeps the whole explanation in the fold: one signature, no gas, and what others see", async () => {
    render(await LoginPage());
    const fold = screen.getByText("What signing in does").closest("details") as HTMLDetailsElement;
    for (const line of [
      "Your wallet shows a short message and you sign it once. There is no password, no gas and no transaction.",
      "The signature only opens your account on this site.",
      "A username and a country, which other players see. Your profile page does not show your wallet address.",
    ]) {
      expect(fold.contains(screen.getByText(line))).toBe(true);
    }
  });
});

describe("the table route", () => {
  it("tells the table page that the server could not say who is signed in", async () => {
    vi.mocked(getMeIfKnown).mockResolvedValue({ me: null, known: false });
    const page = await TableRoute({ params: Promise.resolve({ id: "1" }) });
    expect(page.props.meKnown).toBe(false);
  });
});

describe("a player's profile", () => {
  it("shows who it is before the numbers", async () => {
    await renderPlayer(false);
    expect(screen.getByTestId("player-heading").textContent).toBe("night_owl");
    expect(screen.getByText("Netherlands · Member since December 20, 2026")).toBeTruthy();
    expect(screen.getByRole("link", { name: "All time" }).getAttribute("href")).toBe("/players/night_owl?period=all");
    expect(screen.queryByText(BOT_LINE)).toBeNull();
  });

  it("is not found, without asking the API, for a name longer than the rules allow", async () => {
    vi.mocked(serverApi).mockClear();
    vi.mocked(notFound).mockImplementationOnce(() => {
      throw new Error("NEXT_NOT_FOUND");
    });
    const page = PlayerPage({ params: Promise.resolve({ username: "x".repeat(17) }), searchParams: Promise.resolve({}) });
    await expect(page).rejects.toThrow("NEXT_NOT_FOUND");
    expect(serverApi).not.toHaveBeenCalled();
  });

  it("shows the numbers and folds what they mean", async () => {
    await renderPlayer(true);
    const fold = screen.getByText("What these numbers mean").closest("details") as HTMLDetailsElement;
    expect(document.querySelectorAll("details")).toHaveLength(1);
    expect(fold.open).toBe(false);
    expect(screen.getByTestId("stat-netWei").closest("details")).toBeNull();
    expect(screen.getByText(BOT_LINE).closest("details")).toBeNull();
    expect(visibleText(document.body)).not.toContain("Share of hands");
    expect(fold.textContent).toContain("Share of showdowns the player won.");
  });

  it("keeps a house bot's tag and its line", async () => {
    await renderPlayer(true);
    expect(screen.getByTestId("player-heading").textContent).toBe("night_owlBOT");
    expect(screen.getByText(BOT_LINE)).toBeTruthy();
  });
});
