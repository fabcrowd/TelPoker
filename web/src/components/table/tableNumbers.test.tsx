// A replacement table (ids 11 to 17) is known by the old number: people see the number, links and requests keep the id,
// and an old link to a table that is no longer in service leads to the one with that number.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { LobbyTableView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lobbyTable } from "../../lib/lobby/fixtures";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown, tables: null as unknown[] | null, asked: [] as string[], replace: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace, push: () => undefined }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));
vi.mock("../../lib/api", () => {
  class ApiError extends Error {}
  return {
    apiRequest: async (path: string) => {
      mocks.asked.push(path);
      if (path === "/api/tables" && mocks.tables === null) throw new ApiError("down");
      return { data: path === "/api/tables" ? mocks.tables : path === "/api/events" ? [] : CONFIG, meta: undefined };
    },
    ApiError,
    pageHead: async () => ({ headers: new Headers() }),
  };
});
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";
import { setDisplayChain } from "../../lib/unit";

setDisplayChain(731);

const noop = async (): Promise<void> => undefined;
const base: WalletSession = {
  provider: null, me: null, meLoaded: true, account: null, chainOk: false, wallet: null, lobby: null, decision: null,
  sessionKey: null, chain: null, error: null, networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined,
  signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};

function setup(state: PublicTableState | null, extra: Partial<TableSocket> = {}): void {
  mocks.session = base;
  mocks.socket = { connected: true, attempts: 0, authed: false, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: vi.fn(), reconnect: vi.fn(), ...extra } satisfies TableSocket;
}
const unknown = (): void => setup(null, { notice: "No such table.", noticeCode: "UNKNOWN_TABLE", noticeSeq: 1 });
const settle = async (): Promise<void> => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
const listed = (id: number, number?: number): LobbyTableView => lobbyTable(id, 0, number === undefined ? {} : { number });

beforeEach(() => {
  mocks.tables = [];
  mocks.asked = [];
  mocks.replace.mockClear();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a replacement table is known by its number", () => {
  it("shows the number in the top bar and the invite, and keeps the id in the link", async () => {
    setup(tableState({ table: 11, number: 1 }));
    render(<TablePage tableId={11} />);
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Table 1");
    fireEvent.click(screen.getAllByTestId("invite-friend")[0]!);
    const panel = screen.getByTestId("invite-panel");
    expect(panel.getAttribute("aria-label")).toBe("Invite a friend to Table 1");
    expect(panel.innerHTML).toContain("/table/11");
  });

  it("takes the number the server read for the page until the table's state is there", async () => {
    setup(null);
    render(<TablePage tableId={11} initialNumber={1} />);
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Table 1");
  });
});

describe("an old link to a table that has been replaced", () => {
  it("leads to the table with that number, keeping the query string", async () => {
    window.history.replaceState(null, "", "/table/1?from=invite&x=2");
    mocks.tables = [listed(11, 1), listed(12, 2)];
    unknown();
    render(<TablePage tableId={1} />);
    await settle();
    expect(mocks.replace.mock.calls).toEqual([["/table/11?from=invite&x=2"]]);
  });

  it("stays where a table with that id is in service", async () => {
    mocks.tables = [listed(1), listed(11, 1)];
    unknown();
    render(<TablePage tableId={1} />);
    await settle();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByTestId("no-such-table")).toBeTruthy();
  });

  it("says what it says today while the list cannot be read, and asks once", async () => {
    mocks.tables = null;
    unknown();
    const view = render(<TablePage tableId={1} />);
    await settle();
    view.rerender(<TablePage tableId={1} />);
    await settle();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByTestId("no-such-table").textContent).toContain("There is no table 1");
    expect(mocks.asked.filter((p) => p === "/api/tables")).toHaveLength(1);
  });
});
