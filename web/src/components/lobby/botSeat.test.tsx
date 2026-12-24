// The lobby and the setup check at a full table where a house bot's seat can be taken (PLAN 3.12 "Taking a bot's seat").
import type { LobbyTableView, MyAccount } from "@telcoinpoker/shared";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lobbyTable, TEL } from "../../lib/lobby/fixtures";
import { loadBalances, loadTables } from "../../lib/lobby/load";
import { filterTables, quickSeat } from "../../lib/lobby/tables";
import { cheapestTable } from "../../lib/onboarding/diagnose";
import { resolveWallet, type Eip1193Provider } from "../../lib/wallet";
import { HelpView } from "../faq/HelpView";
import { Lobby } from "./Lobby";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../../lib/api", async (original) => ({ ...(await original<object>()), apiRequest: vi.fn(async () => ({ data: { enabled: false }, meta: undefined })) }));
vi.mock("../../lib/lobby/load", () => ({ loadTables: vi.fn(), loadBalances: vi.fn() }));
vi.mock("../../lib/wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));

const ME: MyAccount = { address: "0x00000000000000000000000000000000000000d4", profile: { bot: false, username: "zed", country: "US", memberSince: "2026-12-01T00:00:00.000Z", showOnLeaderboards: true } };
const provider: Eip1193Provider = { request: async ({ method }) => (method === "eth_chainId" ? "0x7e1" : [ME.address]) };

/** A full table whose last `bots` seats are house bots. */
function full(id: number, bots: number, over: Partial<LobbyTableView> = {}): LobbyTableView {
  const table = lobbyTable(id, 6, { houseBots: bots, claims: [] });
  return { ...table, seats: table.seats.map((s) => ({ ...s, bot: s.seat >= 6 - bots })), ...over };
}

const settle = (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(10)));
async function show(tables: LobbyTableView[]): Promise<void> {
  vi.mocked(loadTables).mockResolvedValue(tables);
  render(<Lobby initialTables={tables} me={ME} networkName={null} chainId={2017} />);
  await settle();
}
const row = (id: number) => within(screen.getByTestId(`lobby-row-${id}`));
const check = () => screen.getByTestId("setup-check");
/** The setup check stands on /help, with the same table list as the lobby. */
async function showCheck(tables: LobbyTableView[]): Promise<void> {
  vi.mocked(loadTables).mockResolvedValue(tables);
  render(<HelpView initialTables={tables} me={ME} chainId={2017} />);
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
  vi.mocked(loadBalances).mockResolvedValue({ lobby: 42n * TEL, wallet: 7n * TEL });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("a full table with a bot seat to take", () => {
  it.each([
    [1, "Full · 1 bot seat you can take"],
    [2, "Full · 2 bot seats you can take"],
  ])("with %i says how many, and offers Sit", async (bots, text) => {
    await show([full(1, bots)]);
    expect(row(1).getByText(text)).toBeTruthy();
    expect(row(1).queryByText("Table full")).toBeNull();
    expect(row(1).getByRole("link", { name: "Sit at Table 1" }).getAttribute("href")).toBe("/table/1");
    expect(screen.getByTestId("lobby-quick-seat").getAttribute("href")).toBe("/table/1");
  });

  it.each([
    ["the table service sends no claims", full(1, 1, { claims: undefined })],
    ["every bot seat is claimed", full(1, 1, { claims: [5] })],
    ["only people sit there", full(1, 0)],
  ])("is just full when %s", async (_, table) => {
    await show([table]);
    expect(row(1).getByText("Table full")).toBeTruthy();
    expect(row(1).queryByRole("link", { name: "Sit at Table 1" })).toBeNull();
    expect(screen.queryByTestId("lobby-quick-seat")).toBeNull();
    for (const words of ["bot seat you can take", "bot seats you can take"]) expect(document.body.textContent).not.toContain(words);
  });

  it("is not hidden by Hide full, which still hides a table that is just full", () => {
    const tables = [full(1, 1), full(2, 0), full(3, 1, { claims: undefined }), lobbyTable(4, 0)];
    expect(filterTables(tables, { hideFull: true, search: "" }).map((t) => t.id)).toEqual([1, 4]);
  });

  it("comes after a free seat in Quick seat and in the setup check's choice", () => {
    const tables = [full(1, 1), lobbyTable(2, 0)];
    expect(quickSeat(tables, null)?.id).toBe(2);
    expect(quickSeat([full(1, 1)], null)?.id).toBe(1);
    expect(cheapestTable(tables)?.id).toBe(2);
    expect(cheapestTable([full(1, 0), full(2, 1)])?.id).toBe(2);
  });

  it("keeps the setup check from saying that every table is full", async () => {
    await showCheck([full(1, 0), full(2, 1)]);
    expect(check().textContent).not.toContain("every table is full");
    expect(check().getAttribute("data-found")).toBe("ready");
    expect(check().textContent).toContain("Everything is ready. Every seat is taken, but you can take a bot's seat.");
    expect(within(check()).getByRole("link", { name: "Go to table 2" })).toBeTruthy();
  });

  it("still says every table is full without claims", async () => {
    await showCheck([full(1, 1, { claims: undefined })]);
    expect(check().textContent).toContain("every table is full");
  });
});
