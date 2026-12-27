import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { EventView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";
import { MINUTE, openEvent, START, tournament } from "../../lib/events/fixtures";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown, events: [] as unknown[], pending: null as Promise<unknown> | null, asked: [] as string[] }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));
vi.mock("../../lib/api", () => ({
  apiRequest: async (path: string) => (mocks.asked.push(path), { data: path === "/api/events" ? await (mocks.pending ?? mocks.events) : CONFIG, meta: undefined }),
  ApiError: class extends Error {},
  pageHead: async () => ({ headers: new Headers({ date: new Date(Date.now()).toUTCString() }) }),
}));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "../table/TablePage";
import { setDisplayChain } from "../../lib/unit";

setDisplayChain(731);

const noop = async (): Promise<void> => undefined;
const base: WalletSession = {
  provider: null, me: null, meLoaded: true, account: null, chainOk: false, wallet: null, lobby: null, decision: null,
  sessionKey: null, chain: null, error: null, networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined,
  signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const ready = (username: string): WalletSession => ({
  ...base, provider: { request: async () => null }, me: { address: ADDRESS, profile: { username, country: "NL", memberSince: "2026-01-01" } as never },
  account: ADDRESS, chainOk: true, wallet: 5n, lobby: 10n ** 21n, decision: "ready", sessionKey: ("0x" + "11".repeat(32)) as `0x${string}`,
});

function setup(session: WalletSession, state: PublicTableState | null, extra: Partial<TableSocket> = {}): void {
  mocks.session = session;
  mocks.socket = { connected: true, attempts: 0, authed: true, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: vi.fn(), reconnect: vi.fn(), ...extra } satisfies TableSocket;
}
const at = (event: EventView | null, over: Partial<PublicTableState> = {}): PublicTableState => tableState({ table: event?.table ?? 9, event, ...over });
const tick = async (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START - 42 * MINUTE - 10_000);
  mocks.events = [];
  mocks.asked = [];
  mocks.pending = null;
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a table that is closed for new players", () => {
  it("shows the calm panel with the countdown and sign-in, then opens by itself at the second", async () => {
    setup(base, at(openEvent()));
    render(<TablePage tableId={3} />);
    await tick(0);
    const panel = screen.getByTestId("event-panel");
    expect(panel.textContent).toContain("Saturday game");
    expect(panel.textContent).toContain("Opens in 42:10");
    expect(panel.querySelector("[data-testid=connect-button]")).not.toBeNull();
    expect(screen.getAllByTestId("connect-button")).toHaveLength(1);
    expect(panel.querySelector("[aria-live]")).toBeNull();
    expect(screen.getByTestId("event-said").textContent).toBe("");
    await tick(42 * MINUTE + 10_000);
    expect(screen.queryByTestId("event-panel")).toBeNull();
    expect(screen.getByTestId("event-said").textContent).toBe("Table 3 is open");
  });

  it("offers no seat until it opens, and the seat buttons then come without a new state", async () => {
    setup(ready("carol"), at(openEvent()));
    render(<TablePage tableId={3} />);
    await tick(0);
    expect(screen.queryByTestId("sit-here-2")).toBeNull();
    await tick(43 * MINUTE);
    expect(screen.getByTestId("sit-here-2")).toBeTruthy();
  });

  it("leads nowhere from an empty seat that nobody may take", async () => {
    setup(base, at(openEvent()));
    render(<TablePage tableId={3} />);
    await tick(0);
    expect(screen.queryByTestId("empty-seat-2")).toBeNull();
    expect(screen.getByTestId("seat-2-plate")).toBeTruthy();
  });

  it("says that a replacement table is open by its number", async () => {
    setup(base, at(openEvent(), { number: 1 }));
    render(<TablePage tableId={3} />);
    await tick(0);
    await tick(43 * MINUTE);
    expect(screen.getByTestId("event-said").textContent).toBe("Table 1 is open");
  });

  it("gives a seated player a strip, never the panel", async () => {
    setup(ready("alice"), at(openEvent()));
    render(<TablePage tableId={3} />);
    await tick(0);
    expect(screen.queryByTestId("event-panel")).toBeNull();
    expect(screen.getByTestId("event-strip").textContent).toContain("Opens in 42:10");
  });

  it("waits quietly when the server says not yet, then offers the seat again", async () => {
    vi.setSystemTime(START + 500);
    const state = at(openEvent());
    setup(ready("carol"), state);
    const view = render(<TablePage tableId={3} />);
    await tick(0);
    setup(ready("carol"), state, { notice: "This table opens at 2027-01-09 20:00 UTC. No new players until then.", noticeCode: "REJECTED", noticeSeq: 1 });
    view.rerender(<TablePage tableId={3} />);
    await tick(0);
    expect(screen.queryByTestId("table-notice")).toBeNull();
    expect(screen.queryByTestId("sit-here-2")).toBeNull();
    expect(screen.getByTestId("event-panel").textContent).toContain("Opening now");
    await tick(5_000);
    expect(screen.getByTestId("sit-here-2")).toBeTruthy();
    expect(screen.queryByTestId("table-notice")).toBeNull();
  });

  it("says nothing more of a table that has opened, though its state still carries the event", async () => {
    vi.setSystemTime(START + 5 * MINUTE);
    setup(ready("alice"), at(openEvent()));
    render(<TablePage tableId={3} />);
    await tick(0);
    expect(screen.queryByTestId("event-strip")).toBeNull();
    expect(screen.queryByTestId("event-panel")).toBeNull();
  });

  it("changes nothing for an older server", async () => {
    setup(ready("carol"), tableState());
    render(<TablePage tableId={9} />);
    await tick(0);
    expect(screen.queryByTestId("event-panel")).toBeNull();
    expect(screen.queryByTestId("event-strip")).toBeNull();
    expect(screen.getByTestId("sit-here-2")).toBeTruthy();
    expect(mocks.asked).not.toContain("/api/events");
  });
});

describe("a tournament's table with no tournament", () => {
  const quiet = (): PublicTableState => at(null, { seats: [] });

  it.each([["signed out", base], ["signed in", ready("carol")]])("says so to somebody %s, with the other tables as the one way on", async (_who, session) => {
    setup(session, quiet());
    render(<TablePage tableId={9} />);
    await tick(0);
    expect(document.body.textContent).toContain("No tournament is planned here.");
    const other = screen.getByTestId("other-tables");
    expect(other.getAttribute("href")).toBe("/#tables");
    expect(other.className).toContain("primary");
    expect(screen.queryByTestId("connect-button")).toBeNull();
    expect(screen.queryByTestId("sit-here-2")).toBeNull();
    expect(screen.queryByTestId("empty-seat-2")).toBeNull();
    expect(screen.queryByTestId("invite-friend")).toBeNull();
    expect(screen.queryByTestId("band-invite")).toBeNull();
    expect(screen.queryByTestId("topbar-invite")).toBeNull();
    expect(screen.queryByTestId("event-panel")).toBeNull();
  });

  it("offers no buy-in in the cashier, and keeps Withdraw", async () => {
    setup({ ...ready("carol"), decision: "first-time", sessionKey: null }, quiet());
    render(<TablePage tableId={9} />);
    await tick(0);
    expect(screen.getByTestId("cashier")).toBeTruthy();
    expect(screen.getByRole("button", { name: /withdraw/i })).toBeTruthy();
    expect(screen.queryByTestId("buy-in-range")).toBeNull();
    expect(screen.queryByTestId("first-deposit-steps")).toBeNull();
    expect(screen.queryByTestId("first-deposit-bar")).toBeNull();
    expect(screen.queryByTestId("cashier-pick-seat")).toBeNull();
  });

  it("keeps the way to the wallet's network, for a withdrawal", async () => {
    setup({ ...ready("carol"), chainOk: false }, quiet());
    render(<TablePage tableId={9} />);
    await tick(0);
    expect(screen.getByTestId("switch-network")).toBeTruthy();
    expect(document.body.textContent).toContain("No tournament is planned here.");
  });

  it("changes to the countdown by itself when one is planned", async () => {
    setup(base, quiet());
    const view = render(<TablePage tableId={9} />);
    await tick(0);
    setup(base, at(tournament(), { seats: [] }));
    view.rerender(<TablePage tableId={9} />);
    await tick(0);
    expect(screen.getByTestId("event-panel")).toBeTruthy();
    expect(document.body.textContent).not.toContain("No tournament is planned here.");
  });

  it.each(["expired", "missing", "mismatch"] as const)("offers no renewal that does nothing with a key that is %s", async (decision) => {
    setup({ ...ready("carol"), decision }, quiet(), { authed: false, notice: "Prove your session key.", noticeCode: "NOT_AUTHENTICATED", noticeSeq: 1 });
    render(<TablePage tableId={9} />);
    await tick(0);
    expect(screen.queryByRole("button", { name: /renew/i })).toBeNull();
    expect(screen.queryByTestId("notice-renew-key")).toBeNull();
    expect(screen.queryByTestId("renew-session-key")).toBeNull();
    expect(screen.getByRole("button", { name: /withdraw/i })).toBeTruthy();
  });

  it.each([["is still out", () => new Promise(() => undefined)], ["has failed", () => Promise.reject(new Error("down"))]])("claims nothing while the read of the events %s, and offers no seat", async (_how, answer) => {
    const failing = answer();
    failing.catch(() => undefined);
    mocks.pending = failing;
    setup(base, quiet());
    render(<TablePage tableId={9} />);
    await tick(0);
    expect(document.body.textContent).not.toContain("No tournament is planned here.");
    expect(screen.getByTestId("other-tables")).toBeTruthy();
    expect(screen.queryByTestId("connect-button")).toBeNull();
    expect(screen.queryByTestId("sit-here-2")).toBeNull();
    expect(screen.queryByTestId("empty-seat-2")).toBeNull();
  });

  it("asks again when a game ends under the reader, and claims nothing from the older answer", async () => {
    setup(base, quiet());
    const view = render(<TablePage tableId={9} />);
    await tick(0);
    setup(base, at(tournament({ startedAtMs: START }), { seats: [] }));
    view.rerender(<TablePage tableId={9} />);
    await tick(0);
    let answer: (events: EventView[]) => void = () => undefined;
    mocks.pending = new Promise<EventView[]>((resolve) => (answer = resolve));
    setup(base, quiet());
    view.rerender(<TablePage tableId={9} />);
    await tick(0);
    expect(document.body.textContent).not.toContain("No tournament is planned here.");
    await act(async () => answer([tournament({ startedAtMs: START, finishedAtMs: START, winner: "bob" })]));
    await tick(0);
    expect(screen.getByTestId("event-panel").textContent).toContain("bob won");
    expect(document.body.textContent).not.toContain("No tournament is planned here.");
  });

  it("says nothing of it to a player with a seat", async () => {
    setup(ready("alice"), at(null));
    render(<TablePage tableId={9} />);
    await tick(0);
    expect(document.body.textContent).not.toContain("No tournament is planned here.");
    expect(screen.getByTestId("exits")).toBeTruthy();
  });
});

describe("a tournament at the table", () => {
  const seats = tableState().seats;

  it("tells the rules in short lines before the seats open, without claiming the contract runs it", async () => {
    setup(base, at(tournament(), { seats: [] }));
    render(<TablePage tableId={9} />);
    await tick(0);
    const text = screen.getByTestId("event-panel").textContent ?? "";
    for (const line of ["Everyone starts with 40.00 TEL", "double every 8 minutes", "No new chips", "Last one standing keeps the chips on the table", "Who leaves takes the chips they still have and is out"]) expect(text).toContain(line);
    expect(text).not.toMatch(/contract/i);
  });

  it("seats with a fixed buy-in, no slider, and the sentence about leaving beside the button", async () => {
    vi.setSystemTime(START - 9 * MINUTE - 40_000);
    setup(ready("carol"), at(tournament()));
    render(<TablePage tableId={9} />);
    await tick(0);
    expect(screen.getByTestId("event-strip").textContent).toContain("Seats are open. Starts in 09:40. 2 of 3 seated, 3 needed");
    fireEvent.click(screen.getByTestId("sit-here-2"));
    const panel = screen.getByTestId("sit-panel");
    expect(panel.querySelector("input")).toBeNull();
    expect(panel.textContent).toContain("40.00 TEL");
    expect(panel.textContent).toContain("If you leave, you take the chips you still have and you are out.");
    fireEvent.click(screen.getByTestId("sit-confirm"));
  });

  it("names the one fixed buy-in in the cashier, not the ordinary range", async () => {
    vi.setSystemTime(START - 9 * MINUTE);
    setup(ready("carol"), at(tournament()));
    render(<TablePage tableId={9} />);
    await tick(0);
    expect(screen.getByTestId("buy-in-range").textContent).toBe("This table's buy-in is 40.00 TEL, the same for everyone.");
  });

  it("shows the level, the next blinds and players left, with no vote, host or top-up", async () => {
    vi.setSystemTime(START + 8 * MINUTE + 1_000);
    const votes = { open: null, last: null, level: 0, canDouble: true, waits: [] } as never;
    setup(ready("alice"), at(tournament({ startedAtMs: START }), { votes, holds: [{ seat: 2, username: "alice", untilMs: START + 60 * MINUTE }] }), { host: true });
    render(<TablePage tableId={9} />);
    await tick(0);
    const strip = screen.getByTestId("event-strip").textContent ?? "";
    expect(strip).toContain("Level 2");
    expect(strip).toContain("in 7:59".replace("7:59", "07:59"));
    expect(strip).toContain("2 players left");
    expect(screen.queryByTestId("drawer-tab-votes")).toBeNull();
    expect(screen.queryByTestId("top-up-panel")).toBeNull();
  });

  it("tells a player who is out their place", async () => {
    vi.setSystemTime(START + MINUTE);
    const results = [{ place: 3, username: "carol", reason: "out_of_chips" as const, chips: "0", atMs: START }];
    setup(ready("carol"), at(tournament({ startedAtMs: START, results }), { seats }));
    render(<TablePage tableId={9} />);
    await tick(0);
    expect(screen.getByTestId("event-strip").textContent).toContain("You finished 3rd");
    expect(screen.queryByTestId("sit-here-2")).toBeNull();
  });

  it("reads the ended game from the events and names the winner and the places", async () => {
    vi.setSystemTime(START + 60 * MINUTE);
    const results = [
      { place: 1, username: "bob", reason: "won" as const, chips: "9", atMs: START },
      { place: 2, username: "alice", reason: "out_of_chips" as const, chips: "0", atMs: START },
    ];
    mocks.events = [tournament({ startedAtMs: START, finishedAtMs: START + 50 * MINUTE, winner: "bob", results })];
    setup(base, at(null, { seats: [] }));
    render(<TablePage tableId={9} />);
    await tick(0);
    const panel = screen.getByTestId("event-panel").textContent ?? "";
    expect(panel).toContain("bob won");
    expect(panel).toContain("2. alice");
    expect(screen.queryByTestId("sit-here-2")).toBeNull();
  });

  it("says why a game was called off and where the chips are", async () => {
    vi.setSystemTime(START + 60 * MINUTE);
    mocks.events = [tournament({ calledOffAtMs: START + 10 * MINUTE, callOffReason: "Too few players sat down." })];
    setup(base, at(null, { seats: [] }));
    render(<TablePage tableId={9} />);
    await tick(0);
    const panel = screen.getByTestId("event-panel").textContent ?? "";
    expect(panel).toContain("Too few players sat down.");
    expect(panel).toContain("back in the lobby balance");
  });
});
