import type { LobbyTableView, MyAccount } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lobbyTable, TEL } from "../../lib/lobby/fixtures";
import { loadBalances, loadTables } from "../../lib/lobby/load";
import { Lobby } from "./Lobby";

vi.mock("../../lib/lobby/load", () => ({ loadTables: vi.fn(), loadBalances: vi.fn() }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh }) }));

const ME: MyAccount = {
  address: "0x00000000000000000000000000000000000000d4",
  profile: { bot: false, username: "bob", country: "US", memberSince: "2026-12-01T00:00:00.000Z", showOnLeaderboards: true },
};
const settle = (ms = 0): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

/** Renders the page as the server sent it, with a server that keeps answering the same list. */
async function show(tables: LobbyTableView[] | null, me: MyAccount | null = null): Promise<void> {
  if (tables !== null) vi.mocked(loadTables).mockResolvedValue(tables);
  render(<Lobby initialTables={tables} me={me} chainId={2017} />);
  await settle();
}
const aside = () => within(screen.getByTestId("lobby-preview"));
const row = (id: number) => within(screen.getByTestId(`lobby-row-${id}`));

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(loadBalances).mockResolvedValue({ lobby: 42n * TEL, wallet: 7n * TEL });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe("Lobby with one table", () => {
  it("shows the real counts, stakes and seats, and a dash where there is no number", async () => {
    await show([lobbyTable(1, 2)]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Cash games");
    expect(screen.getByTestId("lobby-summary").textContent).toBe("1 table open · 2 players seated");
    expect(row(1).getByTestId("lobby-blinds").textContent).toContain("0.0005 / 0.001");
    expect(row(1).getByTestId("lobby-buyin").textContent).toContain("0.04 – 0.1");
    expect(row(1).getByTestId("lobby-seats").textContent).toContain("2/6");
    expect(row(1).getByTestId("lobby-seats").querySelectorAll('[data-taken="true"]')).toHaveLength(2);
    expect(row(1).getByTestId("lobby-seats").querySelectorAll('[data-taken="false"]')).toHaveLength(4);
    expect(row(1).getByTestId("lobby-avg-pot").textContent).toContain("–");
    expect(row(1).getByTestId("lobby-hands-per-hour").textContent).toBe("Hands, last hour –");
    expect(screen.queryByText(/per hour/i)).toBeNull();
  });

  it("has no filters, and every way in leads to the table", async () => {
    await show([lobbyTable(1, 2)]);
    expect(screen.queryByTestId("lobby-filters")).toBeNull();
    for (const link of [screen.getByTestId("lobby-quick-seat"), row(1).getByRole("link", { name: "Sit at Table 1" }), aside().getByRole("link", { name: "Open table" })]) {
      expect(link.getAttribute("href")).toBe("/table/1");
    }
  });

  for (const [what, table, me] of [
    ["a signed-out visitor", lobbyTable(1, 2), null],
    // The fixture's second seat is bob's, so the player here who is not seated has another name.
    ["a signed-in player", lobbyTable(1, 2), { ...ME, profile: { ...ME.profile!, username: "zoe" } }],
    ["a full table", lobbyTable(1, 6), null],
    ["a table waiting for players", lobbyTable(1, 1, { status: "idle" }), null],
  ] as const) {
    it(`gives a row a quiet Watch link to the table, for ${what}`, async () => {
      await show([table], me);
      const watch = row(1).getByRole("link", { name: "Watch Table 1" });
      expect(watch.textContent).toBe("Watch");
      expect(watch.getAttribute("href")).toBe("/table/1");
      expect(watch.className).not.toContain("primary");
    });
  }

  for (const [what, table, me] of [
    ["a stopped table", lobbyTable(1, 2, { status: "stopped" }), null],
    ["a halted table", lobbyTable(1, 2, { status: "halted" }), null],
    ["a table still opening", lobbyTable(1, 0, { status: "starting" }), null],
    ["the player seated there, who has Return to their seat", lobbyTable(1, 2, { held: [{ seat: 3, username: "bob" }] }), ME],
  ] as const) {
    it(`has no Watch link for ${what}`, async () => {
      await show([table], me);
      expect(row(1).queryByRole("link", { name: "Watch Table 1" })).toBeNull();
    });
  }

  it("draws every seat of the selected table, and the pot of a hand in play", async () => {
    await show([lobbyTable(1, 2, { handInPlay: true, pot: (3n * TEL).toString() })]);
    expect(aside().getAllByRole("listitem")).toHaveLength(6);
    expect(aside().getByText("alice")).toBeTruthy();
    expect(aside().getAllByText("Open seat")).toHaveLength(4);
    expect(aside().getByTestId("lobby-pot").textContent).toBe("Pot3");
  });

  it("says what a table without a hand is doing", async () => {
    await show([lobbyTable(1, 1)]);
    expect(aside().getByTestId("lobby-pot").textContent).toBe("Waiting for players");
  });

  it("offers no seat at a full table", async () => {
    await show([lobbyTable(1, 6)]);
    expect(row(1).getByText("Table full")).toBeTruthy();
    expect(row(1).queryByRole("link", { name: "Sit at Table 1" })).toBeNull();
    expect(screen.queryByTestId("lobby-quick-seat")).toBeNull();
    expect(aside().getByRole("link", { name: "Open table" })).toBeTruthy();
  });

  it("shows a held seat as taken", async () => {
    await show([lobbyTable(1, 1, { maxSeats: 2, held: [{ seat: 1, username: "zoe" }] })]);
    expect(row(1).getByTestId("lobby-seats").textContent).toContain("2/2");
    expect(row(1).getByTestId("lobby-seats").querySelectorAll('[data-taken="true"]')).toHaveLength(2);
    expect(row(1).getByText("Table full")).toBeTruthy();
    expect(screen.queryByTestId("lobby-quick-seat")).toBeNull();
  });

  it("leads the player a seat is held for back to the table", async () => {
    await show([lobbyTable(1, 1, { maxSeats: 2, held: [{ seat: 1, username: ME.profile!.username }] })], { ...ME, profile: { ...ME.profile!, username: "zoe" } });
    expect(row(1).getByText("Table full")).toBeTruthy();
    cleanup();
    await show([lobbyTable(1, 1, { maxSeats: 2, held: [{ seat: 1, username: "zoe" }] })], { ...ME, profile: { ...ME.profile!, username: "zoe" } });
    expect(row(1).getByRole("link", { name: "Return to your seat at Table 1" }).getAttribute("href")).toBe("/table/1");
    expect(screen.queryByTestId("lobby-quick-seat")).toBeNull();
  });

  it("draws a held seat as held in the preview, not as open", async () => {
    await show([lobbyTable(1, 1, { maxSeats: 3, held: [{ seat: 1, username: "zoe" }] })], ME);
    expect(aside().getByText("zoe")).toBeTruthy();
    expect(aside().queryByText("Seat held")).toBeNull();
    expect(aside().getAllByText("Open seat")).toHaveLength(1);
    expect(aside().queryByText("Held for you")).toBeNull();
    cleanup();
    await show([lobbyTable(1, 1, { maxSeats: 2, held: [{ seat: 1, username: "bob" }] })], ME);
    expect(aside().getByText("Held for you")).toBeTruthy();
    expect(aside().getByText("bob")).toBeTruthy();
    expect(aside().queryByText("Open seat")).toBeNull();
    cleanup();
    await show([lobbyTable(1, 1, { maxSeats: 2, held: [{ seat: 1, username: null }] })]);
    expect(aside().getByText("Seat held")).toBeTruthy();
  });

  it("offers no seat at a halted table and does not count it as open", async () => {
    await show([lobbyTable(1, 2, { status: "halted" })]);
    expect(row(1).getByText("Halted")).toBeTruthy();
    expect(screen.queryByTestId("lobby-quick-seat")).toBeNull();
    expect(screen.getByTestId("lobby-summary").textContent).toBe("0 tables open · 2 players seated");
  });
});

describe("Lobby for a player's balance", () => {
  const dear = lobbyTable(1, 0, { minBuyIn: (100n * TEL).toString() });

  it("Quick seat skips a table the player cannot buy in at", async () => {
    await show([dear, lobbyTable(2, 0)], ME);
    expect(screen.getByTestId("lobby-quick-seat").getAttribute("href")).toBe("/table/2");
  });

  /** A server that offers this account a claim, so the row with it stands on the page. */
  const offerClaim = (): void => void vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: true, data: { enabled: true, amountWei: TEL.toString(), available: true, claim: null } })));

  it("sends a player who has claimed and cannot pay for a seat to a table's cashier, where no row stands", async () => {
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 1n, wallet: 0n });
    await show([dear, lobbyTable(2, 0, { minBuyIn: (100n * TEL).toString() })], ME);
    expect(screen.getByTestId("lobby-get-chips").getAttribute("href")).toBe("/table/1");
    expect(document.getElementById("get-started")).toBeNull();
  });

  it("leads to the free chips when no seat is within reach", async () => {
    offerClaim();
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: 0n });
    await show([dear, lobbyTable(2, 0)], ME);
    expect(screen.queryByTestId("lobby-quick-seat")).toBeNull();
    expect(screen.getByTestId("lobby-get-chips").getAttribute("href")).toBe("#get-started");
    expect(document.getElementById("get-started")).not.toBeNull();
  });

  it("offers chips to the player whose held seat costs more than they have", async () => {
    offerClaim();
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: 0n });
    await show([{ ...dear, held: [{ seat: 0, username: ME.profile!.username }] }], ME);
    expect(screen.getByTestId("lobby-get-chips").getAttribute("href")).toBe("#get-started");
  });

  it("does not send a seated player with nothing left to steps that are not on the page", async () => {
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: 0n });
    const mine = lobbyTable(3, 1);
    await show([dear, { ...mine, seats: [{ ...mine.seats[0]!, username: ME.profile!.username }] }], ME);
    expect(screen.queryByTestId("lobby-get-chips")).toBeNull();
  });

  it("keeps Quick seat while the balances cannot be read", async () => {
    vi.mocked(loadBalances).mockRejectedValue(new Error("down"));
    await show([dear], ME);
    expect(screen.getByTestId("lobby-quick-seat").getAttribute("href")).toBe("/table/1");
  });
});

describe("Lobby with several tables", () => {
  it("selects a table for the preview and filters the list", async () => {
    await show([lobbyTable(1, 6), lobbyTable(2, 3), lobbyTable(3, 0)]);
    expect(aside().getByRole("heading").textContent).toBe("Table 1");
    fireEvent.click(row(3).getByRole("button", { name: "Table 3" }));
    expect(aside().getByRole("heading").textContent).toBe("Table 3");
    expect(row(3).getByRole("button", { name: "Table 3" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("checkbox", { name: "Hide full" }));
    expect(screen.queryByTestId("lobby-row-1")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), { target: { value: "table 2" } });
    expect(screen.queryByTestId("lobby-row-3")).toBeNull();
    // The preview never shows a table that the filters took away.
    expect(aside().getByRole("heading").textContent).toBe("Table 2");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), { target: { value: "nothing" } });
    expect(screen.getByTestId("lobby-no-match")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getAllByTestId(/^lobby-row-/)).toHaveLength(3);
  });
});

// On a phone the list is tiles in two columns, so the preview is an item of the list, under the row of tiles that holds the picked table.
describe("The preview inside the list", () => {
  const list = () => screen.getByRole("region", { name: "Cash game tables" });
  const items = () => [...list().querySelectorAll(":scope > ul > li")].map((li) => li.getAttribute("data-testid") ?? li.querySelector("[aria-label^='Preview of']")?.getAttribute("aria-label"));

  it("is absent until a table is picked, then spans under that table's pair of tiles", async () => {
    await show([lobbyTable(1, 2), lobbyTable(2, 3), lobbyTable(3, 0)]);
    expect(items()).toEqual(["lobby-row-1", "lobby-row-2", "lobby-row-3"]);
    fireEvent.click(row(1).getByRole("button", { name: "Table 1" }));
    expect(items()).toEqual(["lobby-row-1", "lobby-row-2", "Preview of Table 1", "lobby-row-3"]);
    expect(row(1).queryByRole("link", { name: "Open table" })).toBeNull();
    fireEvent.click(row(3).getByRole("button", { name: "Table 3" }));
    expect(items()).toEqual(["lobby-row-1", "lobby-row-2", "lobby-row-3", "Preview of Table 3"]);
  });

  it("opens for a lone table by its name too, a halted one included", async () => {
    await show([lobbyTable(1, 2, { status: "halted" })]);
    fireEvent.click(row(1).getByRole("button", { name: "Table 1" }));
    expect(items()).toEqual(["lobby-row-1", "Preview of Table 1"]);
  });

  it("keeps the unit of the blinds and the buy-in apart from the short label", async () => {
    await show([lobbyTable(1, 2)]);
    for (const [cell, name] of [["lobby-blinds", "Blinds"], ["lobby-buyin", "Buy-in"]] as const) {
      const unit = within(row(1).getByTestId(cell)).getByText("(TEL)", { exact: false });
      expect(unit.parentElement?.firstChild?.textContent).toBe(name);
    }
  });
});

describe("Lobby without tables or without a connection", () => {
  it("says that no tables are open and links to the leaderboard", async () => {
    await show([], ME);
    const empty = within(screen.getByTestId("lobby-empty"));
    expect(empty.getByText("No tables are open right now")).toBeTruthy();
    expect(empty.getByRole("link").getAttribute("href")).toBe("/leaderboard");
    expect(screen.queryAllByTestId(/^lobby-row-/)).toHaveLength(0);
    expect(loadBalances).not.toHaveBeenCalled();
  });

  it("still leads a player to the cashier when no table is listed", async () => {
    await show([], ME);
    expect(within(screen.getByTestId("lobby-cashier")).getByRole("link", { name: "Open the cashier" }).getAttribute("href")).toBe("/table/1");
  });

  it("points the cashier at the table it last saw listed, not at table 1", async () => {
    vi.mocked(loadTables).mockResolvedValue([]);
    render(<Lobby initialTables={[lobbyTable(3, 0)]} me={ME} chainId={2017} />);
    await settle();
    expect(within(screen.getByTestId("lobby-cashier")).getByRole("link", { name: "Open the cashier" }).getAttribute("href")).toBe("/table/3");
  });

  it("offers no cashier to a visitor, who has no balance yet", async () => {
    await show([]);
    expect(screen.queryByTestId("lobby-cashier")).toBeNull();
  });

  it("marks the list as old when a refresh fails, and clears that when one works", async () => {
    vi.mocked(loadTables).mockRejectedValueOnce(new Error("down")).mockResolvedValue([lobbyTable(1, 3)]);
    render(<Lobby initialTables={[lobbyTable(1, 2)]} me={null} chainId={null} />);
    await settle();
    expect(screen.getByTestId("lobby-connection").textContent).toContain("Connection lost, retrying");
    expect(screen.getByTestId("lobby-content").getAttribute("data-stale")).toBe("true");
    await settle(5_000);
    expect(screen.getByTestId("lobby-connection").textContent).toBe("");
    expect(screen.getByTestId("lobby-content").getAttribute("data-stale")).toBe("false");
    expect(screen.getByTestId("lobby-summary").textContent).toContain("3 players");
  });

  it("does not claim that there are no tables when the first load failed", async () => {
    vi.mocked(loadTables).mockRejectedValue(new Error("down"));
    await show(null);
    expect(screen.queryByTestId("lobby-empty")).toBeNull();
    expect(screen.getByTestId("lobby-unknown")).toBeTruthy();
    expect(screen.getByTestId("lobby-connection").textContent).toContain("Connection lost, retrying");
  });
});

describe("Lobby the server rendered without the list", () => {
  it("asks the server to render the page again, once, when the browser gets the list", async () => {
    vi.mocked(loadTables).mockImplementation(async () => [lobbyTable(1, 2)]);
    await show(null);
    expect(refresh).toHaveBeenCalledTimes(1);
    await settle(5_000);
    await settle(5_000);
    expect(loadTables).toHaveBeenCalledTimes(3);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("asks for nothing when the server had the list", async () => {
    await show([lobbyTable(1, 2)]);
    await settle(5_000);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("asks for nothing while the browser cannot get the list either", async () => {
    vi.mocked(loadTables).mockRejectedValue(new Error("down"));
    await show(null);
    await settle(5_000);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("Get started", () => {
  it("meets a visitor above the table list", async () => {
    await show([lobbyTable(1, 2)]);
    const steps = screen.getByTestId("get-started");
    const list = screen.getByRole("region", { name: "Cash game tables" });
    expect(steps.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("Helping a newcomer read the lobby", () => {
  const described = (element: Element): string => document.getElementById(element.getAttribute("aria-describedby") ?? "")?.textContent ?? "";

  it("puts the steps above the filters", async () => {
    await show([lobbyTable(1, 2), lobbyTable(2, 0)]);
    expect(screen.getByTestId("get-started").compareDocumentPosition(screen.getByTestId("lobby-filters")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says no sentence under the title, and describes each dash by the line under the list", async () => {
    await show([lobbyTable(1, 2)]);
    expect(screen.queryByText(/No-limit hold'em/)).toBeNull();
    const heads = [...document.querySelectorAll('[aria-hidden="true"] > span')].filter((span) => ["Avg pot", "Hands, last hour"].includes(span.textContent ?? ""));
    expect(heads.map((head) => head.getAttribute("title"))).toEqual([null, null]);
    for (const cell of ["lobby-avg-pot", "lobby-hands-per-hour"]) {
      const dash = row(1).getByTestId(cell).querySelector('[role="img"]')!;
      expect(dash.textContent).toBe("–");
      expect(dash.getAttribute("aria-label")).toBe("not enough hands yet");
      expect(dash.hasAttribute("title")).toBe(false);
      expect(described(dash)).toBe(LINE);
    }
  });

  const LINE = "A dash means fewer than ten settled hands in the last hour.";
  const counted = (id: number) => lobbyTable(id, 2, { stats: { handsSettled: 20, handsPerHour: 20, avgPotBb: 4 } });

  it("shows one line that explains the dash, however many tables show one", async () => {
    await show([lobbyTable(1, 2), lobbyTable(2, 0), counted(3)]);
    const lines = screen.getAllByText(LINE);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.closest("[hidden]")).toBeNull();
    expect(screen.getByRole("region", { name: "Cash game tables" }).contains(lines[0]!)).toBe(true);
  });

  it("has no such line when no listed table shows a dash", async () => {
    await show([counted(1), counted(2)]);
    expect(screen.queryByText(LINE)).toBeNull();
  });

  const staked = (id: number, bigBlind: bigint) => lobbyTable(id, 0, { bigBlind: (bigBlind * TEL).toString() });

  it("draws one, two or three chips for low, middle and high stakes", async () => {
    await show([staked(1, 1n), staked(2, 5n), staked(3, 10n)]);
    for (const [id, name, chips] of [[1, "Low stakes", 1], [2, "Middle stakes", 2], [3, "High stakes", 3]] as const) {
      const glyph = row(id).getByRole("img", { name });
      expect(glyph.getAttribute("title")).toBe(name);
      expect(glyph.querySelectorAll("circle[data-chip]")).toHaveLength(chips);
    }
  });

  it("draws no chips when every table has the same stakes", async () => {
    await show([staked(1, 1n), staked(2, 1n)]);
    expect(screen.queryByRole("img", { name: /stakes$/ })).toBeNull();
  });

  const startRows = () => screen.queryAllByText("Start here").map((tag) => tag.closest("li")?.getAttribute("data-testid"));

  it("marks the row Quick seat picks for a visitor with the steps", async () => {
    await show([lobbyTable(1, 0), lobbyTable(2, 3), lobbyTable(3, 6)]);
    expect(screen.getByTestId("lobby-quick-seat").getAttribute("href")).toBe("/table/2");
    expect(startRows()).toEqual(["lobby-row-2"]);
  });

  it("keeps the kind of table and Start here in one row of tags", async () => {
    await show([lobbyTable(1, 0, { houseBots: 2 }), lobbyTable(2, 0)]);
    const tags = row(1).getByTestId("lobby-kind").parentElement!;
    expect([...tags.children].map((tag) => tag.textContent)).toEqual(["Bots", "Start here"]);
  });

  it("marks no row where the steps are not shown", async () => {
    const tables = [lobbyTable(1, 0), lobbyTable(2, 3)];
    vi.mocked(loadTables).mockResolvedValue(tables);
    render(<Lobby initialTables={tables} me={null} chainId={2018} />);
    await settle();
    expect(screen.queryByTestId("get-started")).toBeNull();
    expect(screen.getByTestId("lobby-quick-seat")).toBeTruthy();
    expect(startRows()).toEqual([]);
  });
});

describe("Help from the lobby", () => {
  it("has no explanation and no help links: the header's menu has them", async () => {
    await show([lobbyTable(1, 2)]);
    expect(screen.queryByRole("region", { name: "How a seat works" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Common questions" })).toBeNull();
    expect(screen.queryByTestId("setup-check")).toBeNull();
    expect(document.querySelectorAll("summary")).toHaveLength(0);
    expect(screen.queryByRole("link", { name: "Common questions" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Check my setup" })).toBeNull();
  });
});

describe("House bots", () => {
  const botTable = lobbyTable(2, 2, { houseBots: 2 });
  const tables = [lobbyTable(1, 2), { ...botTable, seats: botTable.seats.map((s) => ({ ...s, bot: s.seat === 1 })) }];

  it("says which table has bots that join, and nothing about bots elsewhere", async () => {
    await show(tables);
    expect(row(2).getByText("2 bots join when you sit")).toBeTruthy();
    expect(screen.getByTestId("lobby-row-1").textContent).not.toMatch(/bot/i);
    expect(screen.getByTestId("lobby-preview").textContent).not.toMatch(/bot/i);
  });

  it("marks a seated bot next to its name in the preview", async () => {
    await show(tables);
    fireEvent.click(row(2).getByRole("button", { name: "Table 2" }));
    const seats = aside().getAllByRole("listitem");
    expect(seats[1]?.textContent).toContain("bobBOT");
    expect(seats[0]?.textContent).not.toContain("BOT");
  });

  it("speaks of one bot in the singular", async () => {
    await show([lobbyTable(1, 0, { houseBots: 1 })]);
    expect(row(1).getByText("1 bot joins when you sit")).toBeTruthy();
  });
});

describe("Kind of table", () => {
  const kind = (id: number) => row(id).getByTestId("lobby-kind").textContent;
  const listed = () => screen.queryAllByTestId(/^lobby-row-/).map((r) => r.getAttribute("data-testid"));
  const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
  // Table 2 has bots that were all voted out; table 3 is from a server that sends no botsMax.
  const tables = [lobbyTable(1, 2, { botsMax: 0 }), lobbyTable(2, 2, { houseBots: 0, botsMax: 5 }), lobbyTable(3, 2, { houseBots: 2 }), lobbyTable(4, 2)];

  it("tags every row from botsMax, and from houseBots when an older server sends none", async () => {
    await show(tables);
    expect([1, 2, 3, 4].map(kind)).toEqual(["Players only", "Bots", "Bots", "Players only"]);
  });

  it("offers exactly three choices, all tables first, and filters the list by them", async () => {
    await show(tables);
    const group = within(screen.getByRole("radiogroup", { name: "Kind of table" }));
    expect(group.getAllByRole("radio").map((r) => r.closest("label")?.textContent)).toEqual(["All tables", "With bots", "Players only"]);
    expect((group.getByRole("radio", { name: "All tables" }) as HTMLInputElement).checked).toBe(true);
    choose("With bots");
    expect(listed()).toEqual(["lobby-row-2", "lobby-row-3"]);
    choose("Players only");
    expect(listed()).toEqual(["lobby-row-1", "lobby-row-4"]);
    choose("All tables");
    expect(listed()).toHaveLength(4);
  });

  it("says that no table matches and clears the choice", async () => {
    await show([lobbyTable(1, 2), lobbyTable(2, 2)]);
    choose("With bots");
    expect(screen.getByTestId("lobby-no-match")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(listed()).toHaveLength(2);
    expect((screen.getByRole("radio", { name: "All tables" }) as HTMLInputElement).checked).toBe(true);
  });
});

describe("Your money", () => {
  const money = () => within(screen.getByTestId("lobby-money"));

  it("names all three balances of a seated player, who can go back to the seat", async () => {
    await show([lobbyTable(1, 2)], ME);
    expect(money().getByTestId("money-lobby").textContent).toBe("Lobby balance42.0000 TEL");
    expect(money().getByTestId("money-tables").textContent).toBe("At tables100.0000 TEL");
    expect(money().getByTestId("money-wallet").textContent).toBe("Wallet7.0000 TEL");
    expect(money().getByText("Chips you bet in a hand are not counted at tables until that hand ends.")).toBeTruthy();
    expect(money().getByRole("link", { name: "Open the cashier" }).getAttribute("href")).toBe("/table/1");
    expect(row(1).getByRole("link", { name: "Return to your seat at Table 1" })).toBeTruthy();
    expect(screen.queryByTestId("lobby-quick-seat")).toBeNull();
  });

  it("shows dashes and says so when the chain cannot be read", async () => {
    vi.mocked(loadBalances).mockRejectedValue(new Error("rpc"));
    await show([lobbyTable(1, 1)], ME);
    expect(money().getByTestId("money-lobby").textContent).toBe("Lobby balance–");
    expect(money().getByTestId("money-wallet").textContent).toBe("Wallet–");
    expect(money().getByRole("status").textContent).toContain("cannot be read");
  });

  it("shows a visitor no money box and reads no chain", async () => {
    await show([lobbyTable(1, 2)]);
    expect(screen.queryByTestId("lobby-money")).toBeNull();
    expect(screen.queryByTestId("lobby-sign-in")).toBeNull();
    expect(screen.queryByText("Sign in to play")).toBeNull();
    expect(loadBalances).not.toHaveBeenCalled();
  });
});
