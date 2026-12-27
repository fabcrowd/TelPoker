import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ path: "/" as string | null }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.path }));

import { HideAtTable } from "../../app/HideAtTable";
import { TabBar } from "./TabBar";

afterEach(cleanup);

function show(path: string | null): void {
  mocks.path = path;
  render(
    <HideAtTable>
      <TabBar />
    </HideAtTable>,
  );
}

const tabs = (): HTMLElement[] => within(screen.getByRole("navigation", { name: "Tabs" })).getAllByRole("link");
const currentTabs = (): (string | null)[] => tabs().filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent);

describe("TabBar", () => {
  it("holds four links with a visible label and a hidden icon each", () => {
    show("/");
    expect(tabs().map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Tables", "/#tables"],
      ["Practice", "/practice"],
      ["Leaderboard", "/leaderboard"],
      ["Account", "/account"],
    ]);
    for (const tab of tabs()) expect(tab.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it.each([
    ["/", ["Tables"]],
    ["/leaderboard", ["Leaderboard"]],
    ["/account", ["Account"]],
    ["/account/hands", ["Account"]],
    ["/account/limits/history", ["Account"]],
    ["/leaderboard/all", []],
    ["/help", []],
    [null, []],
  ])("marks the current tab at %s", (path, expected) => {
    show(path);
    expect(currentTabs()).toEqual(expected);
  });

  it.each(["/table/1", "/practice"])("is hidden at %s", (path) => {
    show(path);
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});
