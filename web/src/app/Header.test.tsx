import type { MyAccount } from "@telcoinpoker/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ path: "/" as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.path }));

import { Header } from "./Header";

afterEach(cleanup);

const account: MyAccount = {
  address: "0x0000000000000000000000000000000000000001",
  profile: { bot: false, username: "river_fox", country: "NL", memberSince: "2026-12-01T00:00:00.000Z", showOnLeaderboards: true },
};

function show(path: string | null, me: MyAccount | null = null): void {
  mocks.path = path;
  render(<Header me={me} />);
}

const currentLinks = (): string[] => screen.getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent ?? "");

describe("Header", () => {
  it("links the brand and Cash games to the lobby, and Leaderboard to its page", () => {
    show("/");
    expect(screen.getByRole("link", { name: "TelcoinPoker" }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("link", { name: "Cash games" }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("link", { name: "Leaderboard" }).getAttribute("href")).toBe("/leaderboard");
  });

  it("links only to pages that exist", () => {
    show("/");
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/", "/", "/leaderboard", "/login"]);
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

  it("shows the player's flag and name, linked to the account page", () => {
    show("/account", account);
    const link = screen.getByTestId("header-account");
    expect(link.getAttribute("href")).toBe("/account");
    expect(link.textContent).toContain("river_fox");
    expect(link.querySelector("[data-country=NL]")).not.toBeNull();
    expect(link.getAttribute("aria-current")).toBe("page");
  });
});
