import { act, cleanup, render, screen } from "@testing-library/react";
import type { LobbyTableView } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MINUTE, openEvent, START, tournament } from "../../lib/events/fixtures";
import { shortAmount } from "../../lib/lobby/tables";

const mocks = vi.hoisted(() => ({ tables: [] as unknown[] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, replace: () => undefined, push: () => undefined }), usePathname: () => "/" }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));
vi.mock("../../lib/lobby/load", () => ({ loadTables: async () => mocks.tables, loadBalances: async () => ({ lobby: 0n, wallet: 0n }) }));

import { Lobby } from "../lobby/Lobby";

const table = (id: number, extra: Partial<LobbyTableView> = {}): LobbyTableView => ({
  id, name: `Table ${id}`, game: "No-limit hold'em", smallBlind: "1", bigBlind: "2", minBuyIn: "40", maxBuyIn: "200", handFee: "0", maxSeats: 6, houseBots: 0,
  seats: [], status: "idle", handInPlay: false, pot: null, stats: { handsSettled: 0, handsPerHour: null, avgPotBb: null }, ...extra,
});
const show = async (tables: LobbyTableView[]): Promise<void> => {
  mocks.tables = tables;
  render(<Lobby initialTables={tables} me={null} chainId={null} />);
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START - 42 * MINUTE - 10_000);
  vi.stubGlobal("fetch", async () => ({ headers: new Headers({ date: new Date(Date.now()).toUTCString() }) }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the lobby's scheduled games", () => {
  it("counts down on the tile each second, with no Sit while the table takes no new players", async () => {
    await show([table(1, { event: null }), table(3, { event: openEvent() })]);
    const row = screen.getByTestId("lobby-row-3");
    expect(row.textContent).toContain("Saturday game");
    expect(row.textContent).toContain("Opens in 42:10");
    expect(row.querySelector('[aria-label="Sit at Table 3"]')).toBeNull();
    expect(row.querySelector("[aria-live]")).toBeNull();
    expect(screen.getByTestId("lobby-row-1").querySelector('[aria-label="Sit at Table 1"]')).not.toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)));
    expect(row.textContent).toContain("Opens in 42:08");
    await act(async () => void (await vi.advanceTimersByTimeAsync(43 * MINUTE)));
    expect(screen.getByTestId("lobby-row-3").querySelector('[aria-label="Sit at Table 3"]')).not.toBeNull();
    expect(screen.queryByTestId("next-games")).toBeNull();
  });

  it("strips the next games above the list, three at most, and marks tournaments", async () => {
    const game = (n: number) => table(n, { event: openEvent({ id: n, table: n, name: `Game ${n}`, startsAtMs: START + n * MINUTE }) });
    await show([game(1), game(2), game(3), game(4), table(9, { event: tournament({ startsAtMs: START + 9 * MINUTE, closesAtMs: START - 60 * MINUTE }) }), table(10, { event: null })]);
    const strip = screen.getByTestId("next-games");
    expect(strip.textContent).toContain("Game 1");
    expect(strip.textContent).not.toContain("Game 4");
    expect(strip.textContent).toContain("and 2 more");
    expect(strip.querySelectorAll("a")).toHaveLength(3);
    expect(strip.querySelector("a")?.textContent).toBe("See table");
    expect(screen.getByTestId("lobby-row-9").textContent).toContain("Tournament");
    expect(screen.queryByTestId("lobby-row-10")).toBeNull();
  });

  it("shows a tournament table's one fixed buy-in, and the range at every other table", async () => {
    const buyIns = { minBuyIn: (4n * 10n ** 16n).toString(), maxBuyIn: (8n * 10n ** 17n).toString() };
    await show([table(1, buyIns), table(3, { ...buyIns, event: openEvent() }), table(9, { ...buyIns, event: tournament() })]);
    const buyIn = (id: number) => screen.getByTestId(`lobby-row-${id}`).querySelector('[data-testid="lobby-buyin"] > span:last-child')!.textContent;
    expect(buyIn(9)).toBe(shortAmount(buyIns.minBuyIn));
    expect(buyIn(1)).toBe(`${shortAmount(buyIns.minBuyIn)} – ${shortAmount(buyIns.maxBuyIn)}`);
    expect(buyIn(3)).toBe(buyIn(1));
  });

  it("offers no seat at a tournament table whose winner still sits there, and keeps the winner's way back", async () => {
    const winner = { seat: 0, username: "bob", country: "NL", stack: "80", bot: false };
    const tables = [table(9, { event: null, seats: [winner] as never })];
    await show(tables);
    const row = screen.getByTestId("lobby-row-9");
    expect(row.querySelector('[aria-label="Sit at Table 9"]')).toBeNull();
    expect(row.querySelector('[aria-label="Watch Table 9"]')).not.toBeNull();
    expect(screen.queryByTestId("lobby-quick-seat")).toBeNull();
    cleanup();
    render(<Lobby initialTables={tables} me={{ address: "0x00000000000000000000000000000000000000d4", profile: { username: "bob", country: "NL" } } as never} chainId={null} />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(screen.getByTestId("lobby-row-9").querySelector('[aria-label="Return to your seat at Table 9"]')).not.toBeNull();
  });

  it("changes nothing for an older server", async () => {
    await show([table(1), table(9)]);
    expect(screen.queryByTestId("next-games")).toBeNull();
    expect(screen.getByTestId("lobby-row-9")).toBeTruthy();
  });
});
