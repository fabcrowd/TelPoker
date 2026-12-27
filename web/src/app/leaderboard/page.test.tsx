import { MIN_HANDS_FOR_WINRATE, type ApiMeta, type LeaderboardEntry, type MyAccount } from "@telcoinpoker/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ serverApi: vi.fn(), getMe: vi.fn() }));
vi.mock("../../lib/server-api", () => mocks);

import { visibleText } from "../../components/account/visibleText.testing";
import LeaderboardPage from "./page";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const TEL = 10n ** 18n;
const entry = (rank: number, username: string, over: Partial<LeaderboardEntry> = {}): LeaderboardEntry => ({
  rank, username, country: "NL", hands: 3412, netWei: (48_200n * TEL).toString(), bb100: 14.1, bot: false, ...over,
});
const ROWS = [
  entry(1, "Okonkwo"),
  entry(2, "Sven", { netWei: (-1_500n * TEL).toString(), bb100: -5.3 }),
  entry(3, "Mika", { hands: MIN_HANDS_FOR_WINRATE - 1, bb100: 7.9 }),
  entry(4, "Lena_K", { netWei: "0" }),
];
const account = (username: string, showOnLeaderboards = true): MyAccount => ({
  address: "0x0000000000000000000000000000000000000001",
  profile: { username, country: "NL", memberSince: "2026-12-20T00:00:00.000Z", showOnLeaderboards, bot: false },
});

async function show(data: LeaderboardEntry[], meta: ApiMeta & { you?: LeaderboardEntry | null }, me: MyAccount | null = null, query: Record<string, string> = {}) {
  mocks.serverApi.mockResolvedValue({ data, meta });
  mocks.getMe.mockResolvedValue(me);
  return render(await LeaderboardPage({ searchParams: Promise.resolve(query) }));
}
const rows = () => screen.getAllByTestId("leaderboard-row");
const cell = (row: HTMLElement, column: string) => row.querySelector(`[data-column="${column}"]`) as HTMLElement;

describe("leaderboard page", () => {
  it("shows rank, player, hands, signed winnings and BB/100, with one link per row", async () => {
    await show(ROWS, { total: 4 });
    expect(rows()).toHaveLength(4);
    const [first, second, third, fourth] = rows() as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    const link = within(first).getByRole("link");
    expect(link.textContent).toBe("Okonkwo");
    expect(link.getAttribute("href")).toBe("/players/Okonkwo");
    expect(within(first).getByTestId("country-flag").dataset.country).toBe("NL");
    expect(first.querySelector("[data-portrait]")).not.toBeNull();
    expect(cell(first, "hands").textContent).toBe("3,412");
    expect(cell(first, "net").textContent).toBe("+48,200.00");
    expect(cell(first, "net").dataset.sign).toBe("positive");
    expect(cell(first, "bb100").textContent).toBe("14.10");
    expect(cell(second, "net").textContent).toBe("−1,500.00");
    expect(cell(second, "net").dataset.sign).toBe("negative");
    expect(cell(second, "bb100").textContent).toBe("−5.30");
    expect(cell(third, "bb100").textContent).toBe("–");
    expect(cell(fourth, "net").dataset.sign).toBe("zero");
    expect(rows().map((r) => r.hasAttribute("data-top"))).toEqual([true, true, true, false]);
  });

  it.each([["net", "net", "Winnings in TEL"], ["bb100", "bb100", "Big blinds per 100 hands"], ["hands", "hands", "Hands played"]])(
    "marks the ranked column for %s", async (metric, column, label) => {
      await show(ROWS, { total: 4 }, null, { metric, period: "7d" });
      const table = screen.getByRole("table", { name: `${label}, 7 days` });
      const sorted = within(table).getAllByRole("columnheader").filter((h) => h.hasAttribute("aria-sort"));
      expect(sorted.map((h) => [h.dataset.column, h.getAttribute("aria-sort")])).toEqual([[column, "descending"]]);
      expect(within(rows()[0] as HTMLElement).getByTestId("leaderboard-value").dataset.column).toBe(column);
      expect(mocks.serverApi).toHaveBeenCalledWith(`/leaderboard?metric=${metric}&period=7d&limit=50`);
      expect(screen.getByRole("link", { name: "All time" }).getAttribute("href")).toBe(`/leaderboard?metric=${metric}&period=all`);
    });

  const UNRANKED = [entry(1, "Okonkwo", { hands: 40 }), entry(2, "Sven", { hands: MIN_HANDS_FOR_WINRATE - 1 })];

  it("leaves the BB/100 column out when no row has a value", async () => {
    await show(UNRANKED, { total: 5 });
    const table = screen.getByRole("table");
    expect(within(table).queryByRole("columnheader", { name: "BB/100" })).toBeNull();
    expect(table.querySelector('[data-column="bb100"]')).toBeNull();
    expect(table.textContent).not.toContain("BB/100");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(4);
    // The "more players" row spans the columns that are left.
    const more = screen.getByText("3 more players").closest("tr") as HTMLTableRowElement;
    expect([...more.cells].reduce((sum, c) => sum + c.colSpan, 0)).toBe(4);
  });

  it("keeps the BB/100 column when one row has a value, also when it is the pinned one", async () => {
    await show([...UNRANKED, entry(3, "Mika")], { total: 3 });
    expect(screen.getByRole("columnheader", { name: "BB/100" })).toBeTruthy();
    expect(cell(rows()[0] as HTMLElement, "bb100").textContent).toBe("–");
    cleanup();
    await show(UNRANKED, { total: 9, you: entry(9, "river_fox") }, account("river_fox"));
    expect(screen.getByRole("columnheader", { name: "BB/100" })).toBeTruthy();
    expect(cell(screen.getByTestId("leaderboard-you"), "bb100").textContent).toBe("14.10");
  });

  it("stretches a row's one link over the player's box, at least 44 px tall at both sizes", () => {
    const css = readFileSync(resolve(process.cwd(), "src/components/leaderboard/Leaderboard.module.css"), "utf8");
    expect(css).toContain('.name a::after { content: ""; position: absolute; inset: 0; }');
    expect(/\n\.player \{[^}]*\}/.exec(css)?.[0]).toContain("position: relative");
    const heights = [...css.matchAll(/\.player \{[^}]*min-height: (\d+)px/g)].map(([, px]) => Number(px));
    expect(heights).toHaveLength(1);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
  });

  it("shows one number per row on a phone, at 52 px, and keeps the other two for assistive technology", () => {
    const css = readFileSync(resolve(process.cwd(), "src/components/leaderboard/Leaderboard.module.css"), "utf8");
    const phone = css.slice(css.indexOf("@media (max-width: 720px)"));
    const others = /\.others \{[^}]*\}/.exec(phone)?.[0];
    expect(others).toContain("position: absolute");
    expect(others).toContain("width: 1px");
    expect(others).toContain("height: 1px");
    expect(others).toContain("clip-path: inset(50%)");
    expect(phone).not.toMatch(/height: 6\dpx/);
    expect(css).toMatch(/\n\.row > \* \{ height: 52px;/);
  });

  it("pins the caller below the list and counts the players between", async () => {
    await show(ROWS, { total: 41, you: entry(41, "river_fox", { hands: 612 }) }, account("river_fox"));
    expect(screen.getByText("36 more players")).toBeTruthy();
    const you = screen.getByTestId("leaderboard-you");
    expect(within(you).getByRole("link", { name: "You, rank 41" }).getAttribute("href")).toBe("/players/river_fox");
    expect(cell(you, "hands").textContent).toBe("612");
    expect(rows()).toHaveLength(4);
  });

  it("marks the caller inside the list and pins nothing", async () => {
    await show(ROWS, { total: 5, you: ROWS[1] }, account("Sven"));
    expect(screen.queryByTestId("leaderboard-you")).toBeNull();
    expect(screen.getByText("1 more player")).toBeTruthy();
    expect(rows().map((r) => r.hasAttribute("data-you"))).toEqual([false, true, false, false]);
    const own = rows()[1] as HTMLElement;
    expect(within(own).getByText("You")).toBeTruthy();
    expect(within(own).getByRole("link").textContent).toBe("Sven");
  });

  it("leaves out the count when the pinned caller is the only player cut off", async () => {
    await show(ROWS, { total: 5, you: entry(5, "river_fox") }, account("river_fox"));
    expect(screen.queryByText(/more player/)).toBeNull();
    expect(screen.getByTestId("leaderboard-you")).toBeTruthy();
  });

  it("tells a hidden player so and links to the settings; a visitor gets no settings button", async () => {
    await show(ROWS, { total: 4, you: null }, account("ghost", false));
    expect(screen.queryByTestId("leaderboard-you")).toBeNull();
    expect(screen.getByText(/You are hidden now/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open settings" }).getAttribute("href")).toBe("/account");
    cleanup();
    await show(ROWS, { total: 4 });
    expect(screen.queryByText(/You are hidden now/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Open settings" })).toBeNull();
  });

  it("shows the empty panel with a way back to the lobby", async () => {
    await show([], { total: 0 }, null, { metric: "bb100", period: "30d" });
    const empty = screen.getByTestId("leaderboard-empty");
    expect(empty.textContent).toContain(`${MIN_HANDS_FOR_WINRATE} hands`);
    expect(within(empty).getByRole("link", { name: "Back to the lobby" }).getAttribute("href")).toBe("/#tables");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("says that bot chips do not count, and that the list starts from the reset", async () => {
    await show(ROWS, { total: 4 });
    expect(fold("How it is computed").textContent).toContain("Winnings count only chips won from and lost to other players. Chips won from or lost to bots do not count.");
    expect(fold("How it is computed").textContent).toContain("per 100 hands with another player. Each hand counts");
    for (const period of ["7d", "30d"]) {
      cleanup();
      await show([], { total: 0 }, null, { period });
      expect(screen.getByTestId("leaderboard-empty").textContent).toContain("No player has a settled hand to rank in this period (");
      expect(screen.getByTestId("leaderboard-empty").textContent).not.toContain("since the reset");
    }
    cleanup();
    await show([], { total: 0 }, null, { period: "all" });
    const empty = screen.getByTestId("leaderboard-empty");
    expect(empty.textContent).toContain("No player to rank since the reset yet.");
    expect(within(empty).getByRole("link", { name: "Back to the lobby" }).getAttribute("href")).toBe("/#tables");
  });

  it("says when the leaderboard started over, only when the answer says so", async () => {
    await show(ROWS, { total: 4, since: "2026-12-26T23:30:00.000Z" });
    expect(fold("How it is computed").textContent).toContain("The leaderboard started over on December 26, 2026.");
    cleanup();
    await show(ROWS, { total: 4 });
    expect(fold("How it is computed").textContent).not.toContain("started over");
  });

  it("states the real minimum exactly once, and shows the sample banner only for sample data", async () => {
    await show(ROWS, { total: 4, sampleData: true });
    expect(screen.getAllByText(new RegExp(`at least ${MIN_HANDS_FOR_WINRATE} hands`))).toHaveLength(1);
    expect(screen.getByTestId("sample-data-banner")).toBeTruthy();
    cleanup();
    await show(ROWS, { total: 4, sampleData: false });
    expect(screen.queryByTestId("sample-data-banner")).toBeNull();
  });

  const fold = (name: string) => screen.getByText(name).closest("details") as HTMLDetailsElement;

  it("shows the controls and the list, and folds how it is computed and what is private", async () => {
    const { container } = await show(ROWS, { total: 4 });
    for (const name of ["How it is computed", "Privacy"]) expect(fold(name).open, name).toBe(false);
    expect(fold("How it is computed").textContent).toContain("after rake");
    expect(fold("How it is computed").textContent).toContain("A hand counts only once it has settled.");
    expect(fold("Privacy").textContent).toContain("Players can hide themselves from leaderboards");
    expect(screen.getByRole("table").closest("details")).toBeNull();
    const shown = visibleText(container);
    expect(shown).not.toContain("after rake");
    expect(shown).not.toContain("hide themselves");
    // The fold says that only settled hands count, so the page does not say it twice.
    expect(screen.queryByText("Rankings come from settled hands.")).toBeNull();
  });

  it("keeps a hidden player's status and the settings button outside the folds", async () => {
    await show(ROWS, { total: 4, you: null }, account("ghost", false));
    expect(screen.getByText(/You are hidden now/).closest("details")).toBeNull();
    expect(screen.getByRole("link", { name: "Open settings" }).closest("details")).toBeNull();
  });

  it("shows the minimum for BB/100 unfolded on the BB/100 ranking, where it decides who is listed", async () => {
    const { container } = await show(ROWS, { total: 4 }, null, { metric: "bb100" });
    const line = screen.getByText(new RegExp(`at least ${MIN_HANDS_FOR_WINRATE} hands`));
    expect(line.closest("details")).toBeNull();
    expect(screen.getAllByText(new RegExp(`at least ${MIN_HANDS_FOR_WINRATE} hands`))).toHaveLength(1);
    expect(visibleText(container)).toContain(`at least ${MIN_HANDS_FOR_WINRATE} hands`);
  });

  it("keeps the pinned row sticky: its panel clips without becoming a scroll box", () => {
    const css = readFileSync(resolve(process.cwd(), "src/components/leaderboard/Leaderboard.module.css"), "utf8");
    expect(/\.panel\s*\{[^}]*\}/.exec(css)?.[0]).toContain("overflow: clip");
    expect(/\.pinned\s*\{[^}]*\}/.exec(css)?.[0]).toContain("position: sticky");
  });
});
