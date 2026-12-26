import { cleanup, render, screen, within } from "@testing-library/react";
import type { PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTracker, type ActionTracker, type LogEntry } from "../../lib/table/actionLog";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import { PHONE_QUERY } from "../../lib/table/layout";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: async () => ({ data: CONFIG, meta: undefined }), ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";
import { WatchLog } from "./Watching";

const noop = async (): Promise<void> => undefined;
const signedOut: WalletSession = {
  provider: null, me: null, meLoaded: true, account: null, chainOk: false, wallet: null, lobby: null, decision: null,
  sessionKey: null, chain: null, error: null, networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined,
  signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};

function setup(state: PublicTableState | null, session: WalletSession = signedOut): void {
  mocks.session = session;
  mocks.socket = { connected: true, attempts: 0, authed: false, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: vi.fn(), reconnect: vi.fn() } satisfies TableSocket;
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === PHONE_QUERY && window.innerWidth < 900, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  setup(tableState());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const band = () => within(screen.getByTestId("action-band"));

for (const [name, width] of [["an upright phone", 390], ["a desktop", 1440]] as const) {
  describe(`the band of a signed-out watcher on ${name}`, () => {
    beforeEach(() => vi.stubGlobal("innerWidth", width));

    it("says they are watching, with one brass button to sign in on this table and a way to the other tables", () => {
      render(<TablePage tableId={1} />);
      expect(screen.getByTestId("action-band").textContent).toContain("You are watching. Sign in to take a seat.");
      const brass = screen.getByTestId("action-band").querySelectorAll(".primary");
      expect(Array.from(brass, (b) => b.textContent)).toEqual(["Sign in to play"]);
      expect(brass[0]!.getAttribute("data-testid")).toBe("connect-button");
      const other = band().getByRole("link", { name: "Other tables" });
      expect(other.getAttribute("href")).toBe("/#tables");
      expect(other.className).not.toContain("primary");
      expect(band().queryByRole("link", { name: "Sign-in page" })).toBeNull();
    });

    it(`has ${width < 900 ? "the" : "no"} short hand log in the band`, () => {
      render(<TablePage tableId={1} />);
      expect(screen.queryByTestId("watch-log") !== null).toBe(width < 900);
    });
  });
}

describe("who is not a watcher", () => {
  it("gives a signed-in player with no seat neither the watching line nor the short log", () => {
    vi.stubGlobal("innerWidth", 390);
    const me = { address: "0x00000000000000000000000000000000000000d4" as const, profile: { username: "carol", country: "NL", memberSince: "2026-01-01" } as never };
    setup(tableState(), { ...signedOut, provider: { request: async () => null }, me, account: me.address as `0x${string}`, chainOk: true, wallet: 5n, lobby: 5n, decision: "ready" });
    render(<TablePage tableId={1} />);
    expect(screen.queryByTestId("watch-log")).toBeNull();
    expect(screen.getByTestId("action-band").textContent).not.toContain("You are watching");
  });
});

const action = (username: string, text: string): LogEntry => ({ type: "action", seat: 0, username, tag: { kind: "check", text } });
const tracker = (entries: LogEntry[], previous: ActionTracker["previous"] = null): ActionTracker => ({ ...emptyTracker(), entries, previous });
const lines = (): string[] => Array.from(screen.getByTestId("watch-log").querySelectorAll("li"), (li) => li.textContent ?? "");

describe("the watcher's short hand log", () => {
  it("leaves the announcing to the page's event region, so no action is heard twice", () => {
    vi.stubGlobal("innerWidth", 390);
    render(<TablePage tableId={1} />);
    expect(screen.getByTestId("event-region").getAttribute("aria-live")).toBe("polite");
    expect(screen.getByTestId("watch-log").closest("[aria-live], [role=status], [role=log]")).toBeNull();
  });

  it("holds what there is when there are fewer than three lines", () => {
    render(<WatchLog tracker={tracker([action("ann", "Check")])} />);
    expect(lines()).toEqual(["ann Check"]);
  });

  it("holds the newest three lines, street headings included", () => {
    render(<WatchLog tracker={tracker([action("ann", "Check"), action("bob", "Fold"), { type: "street", street: 1, board: [] }, action("cy", "Check"), action("dee", "Check")])} />);
    expect(lines()).toEqual(["Flop", "cy Check", "dee Check"]);
  });

  it("shows the last hand's lines between hands, and stays in place when there is nothing", () => {
    const { rerender } = render(<WatchLog tracker={tracker([], { handId: "4", entries: [action("ann", "Fold")] })} />);
    expect(lines()).toEqual(["ann Fold"]);
    rerender(<WatchLog tracker={tracker([])} />);
    expect(lines()).toEqual([]);
  });

  it("keeps a long line in one row with an ellipsis", async () => {
    const long = "a_very_long_player_name_indeed";
    render(<WatchLog tracker={tracker([action(long, "Raise to 1,000,000,000 chips")])} />);
    expect(lines()).toEqual([`${long} Raise to 1,000,000,000 chips`]);
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("src/components/table/Table.module.css", "utf8").replace(/\r\n/g, "\n");
    expect(css).toContain(".watchLog li { height: 18px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }");
  });
});
