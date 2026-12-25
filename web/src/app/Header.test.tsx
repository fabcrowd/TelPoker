import type { MyAccount } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "../lib/api";

const mocks = vi.hoisted(() => ({ path: "/" as string | null, replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.path, useRouter: () => ({ replace: mocks.replace, refresh: mocks.refresh }) }));
vi.mock("../lib/api", async (original) => ({ ...(await original<object>()), apiRequest: vi.fn() }));

import { Header } from "./Header";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const account: MyAccount = {
  address: "0x0000000000000000000000000000000000000001",
  profile: { bot: false, username: "river_fox", country: "NL", memberSince: "2026-12-01T00:00:00.000Z", showOnLeaderboards: true },
};

function show(path: string | null, me: MyAccount | null = null): void {
  mocks.path = path;
  render(<Header me={me} />);
}

const currentLinks = (): string[] => screen.queryAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent ?? "");
// No stylesheet here, so both of the button's labels are in its name; e2e/site-layout.spec.ts checks which one shows.
const helpButton = (): HTMLElement => screen.getByRole("button", { name: /Help/ });
/** The labels a button renders, the chevron aside. */
const labels = (button: HTMLElement): (string | null)[] => [...button.querySelectorAll("span:not([aria-hidden])")].map((span) => span.textContent);
const accountButton = (): HTMLElement => screen.getByTestId("header-account");
/** The names and targets of the links a menu button controls. */
function entries(button: HTMLElement): [string | null, string | null][] {
  fireEvent.click(button);
  const list = document.getElementById(button.getAttribute("aria-controls") ?? "") as HTMLElement;
  return within(list)
    .getAllByRole("link")
    .map((a) => [a.textContent, a.getAttribute("href")]);
}

describe("Header", () => {
  it("links the brand and Cash games to the lobby, and Leaderboard to its page", () => {
    show("/");
    expect(screen.getByRole("link", { name: "TelcoinPoker" }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("link", { name: "Cash games" }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("link", { name: "Leaderboard" }).getAttribute("href")).toBe("/leaderboard");
  });

  it("shows a visitor four things: two links, the Help menu and Sign in", () => {
    show("/");
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/", "/", "/leaderboard", "/login"]);
    expect(screen.getAllByRole("button")).toEqual([helpButton()]);
  });

  it("shows a signed-in player four things: two links, the Help menu and the account menu", () => {
    show("/", account);
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/", "/", "/leaderboard"]);
    expect(screen.getAllByRole("button")).toEqual([helpButton(), accountButton()]);
    expect(accountButton().textContent).toBe("river_fox");
  });

  it("names the site menu Menu for a narrow window and Help for a wide one", () => {
    show("/");
    expect(labels(helpButton())).toEqual(["Menu", "Help"]);
  });

  it.each([
    ["/", "Cash games"],
    ["/leaderboard", "Leaderboard"],
  ])("marks the current page's item inside the site menu at %s", (path, expected) => {
    show(path);
    fireEvent.click(helpButton());
    const list = document.getElementById(helpButton().getAttribute("aria-controls") ?? "") as HTMLElement;
    expect(within(list).getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent)).toEqual([expected]);
  });

  it("lists how to play, the practice table, the questions, the setup check, how it works and the terms under Help", () => {
    show("/");
    expect(entries(helpButton())).toEqual([
      // Shown in a narrow window only, where the bar has no room for them (measured in e2e/site-layout.spec.ts).
      ["Cash games", "/"],
      ["Leaderboard", "/leaderboard"],
      ["How to play", "/learn"],
      ["Practice table", "/practice"],
      ["Common questions", "/help#questions"],
      ["Check my setup", "/help#setup"],
      ["How it works", "/about"],
      ["Terms", "/terms"],
    ]);
  });

  it.each([
    ["/", ["Cash games"]],
    ["/leaderboard", ["Leaderboard"]],
    ["/players/river_fox", []],
    [null, []],
  ])("marks the current page at %s", (path, expected) => {
    show(path);
    expect(currentLinks()).toEqual(expected);
  });

  it.each(["/help", "/about", "/terms", "/learn", "/practice"])("marks the Help menu at %s", (path) => {
    show(path);
    expect(helpButton().hasAttribute("data-current")).toBe(true);
  });

  // The stylesheet shows this second mark in a narrow window only (measured in e2e/site-layout.spec.ts).
  it.each(["/", "/leaderboard"])("marks the site menu for a narrow window only at %s", (path) => {
    show(path);
    expect(helpButton().hasAttribute("data-current-narrow")).toBe(true);
    expect(helpButton().hasAttribute("data-current")).toBe(false);
  });

  it.each(["/help", "/players/river_fox", null])("puts no narrow-window mark on the site menu at %s", (path) => {
    show(path);
    expect(helpButton().hasAttribute("data-current-narrow")).toBe(false);
  });

  it.each(["/account", "/players/river_fox"])("marks the account menu at %s", (path) => {
    show(path, account);
    expect(accountButton().hasAttribute("data-current")).toBe(true);
    expect(helpButton().hasAttribute("data-current")).toBe(false);
  });

  it("offers Sign in to a visitor", () => {
    show("/");
    expect(screen.getByTestId("header-sign-in").getAttribute("href")).toBe("/login");
    expect(screen.queryByTestId("header-account")).toBeNull();
  });

  it("offers Finish setup to an account without a profile", () => {
    show("/", { ...account, profile: null });
    expect(screen.getByRole("link", { name: "Finish setup" }).getAttribute("href")).toBe("/welcome");
    expect(screen.queryByTestId("header-sign-in")).toBeNull();
  });

  it("shows the player's flag and name on the account menu, with the account and the public profile in it", () => {
    show("/account", account);
    expect(accountButton().textContent).toContain("river_fox");
    expect(accountButton().querySelector("[data-country=NL]")).not.toBeNull();
    expect(entries(accountButton())).toEqual([
      ["Account", "/account"],
      ["My public profile", "/players/river_fox"],
    ]);
    expect(screen.getByRole("link", { name: "Account" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  const signOut = async (): Promise<void> => {
    fireEvent.click(accountButton());
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Sign out" })));
  };

  it("signs out and goes to the sign-in page", async () => {
    vi.mocked(apiRequest).mockResolvedValue({ data: {}, meta: undefined } as never);
    show("/", account);
    await signOut();
    expect(apiRequest).toHaveBeenCalledWith("/api/auth/logout", { method: "POST" });
    expect(mocks.replace).toHaveBeenCalledWith("/login");
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("says so when signing out fails", async () => {
    vi.mocked(apiRequest).mockRejectedValue(new Error("Sign out failed."));
    show("/", account);
    await signOut();
    expect(screen.getByRole("alert").textContent).toBe("Sign out failed.");
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});
