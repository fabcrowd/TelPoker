import { cleanup, render, screen } from "@testing-library/react";
import type { MyAccount, PublicTableState, TableStatus } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { TopBar, type TopBarProps } from "./TopBar";

const HAND = "1797909827885";
const hand = { handId: HAND, stage: "betting" as const, buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: null };
const me = { address: "0x00000000000000000000000000000000000000d4", profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } } as unknown as MyAccount;
const nowSeconds = 1_800_000_000;

const bar = (props: Partial<TopBarProps> = {}) => (
  <TopBar
    tableId={1} state={tableState()} me={me} lobby={5n * 10n ** 18n} seated drawerOpen={false} onToggleDrawer={() => {}} onLeave={() => {}} onOpenSettings={() => {}}
    decision="ready" keyExpiry={BigInt(nowSeconds + 6 * 86400 + 60)} nowSeconds={nowSeconds} {...props}
  />
);

beforeEach(() => vi.stubGlobal("innerWidth", 1440));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the one bar", () => {
  it("has the way back, the account, the key, the balance, one Cashier button, settings and Leave table", () => {
    render(bar());
    expect(screen.getByTestId("back-link").getAttribute("href")).toBe("/");
    expect(screen.getByTestId("header-account").getAttribute("href")).toBe("/account");
    expect(screen.getByTestId("header-account").textContent).toContain("alice");
    expect(screen.getByTestId("header-account").querySelector("[data-country=NL]")).not.toBeNull();
    expect(screen.getByTestId("key-chip").textContent).toBe("Key 6d");
    expect(screen.getByTestId("topbar-lobby-balance").textContent).toContain("5.00");
    expect(screen.getByTestId("toggle-drawer").textContent).toBe("Cashier");
    expect(screen.getByTestId("open-settings").getAttribute("aria-label")).toBe("Table settings");
    expect((screen.getByTestId("leave-table") as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText("Add chips")).toBeNull();
    expect(screen.queryByText("Table menu")).toBeNull();
  });

  it("links to where the site header links for a visitor and for an account without a profile", () => {
    const { rerender } = render(bar({ me: null }));
    expect(screen.getByTestId("header-sign-in").getAttribute("href")).toBe("/login");
    rerender(bar({ me: { ...me, profile: null } as MyAccount }));
    expect(screen.getByRole("link", { name: "Finish setup" }).getAttribute("href")).toBe("/welcome");
  });

  it("has the table's name as the page's heading", () => {
    render(bar());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Table 1");
  });

  it("on a narrow screen keeps only back, the name, one menu button and Leave table", () => {
    vi.stubGlobal("innerWidth", 390);
    render(bar());
    expect(screen.getByTestId("toggle-drawer").getAttribute("aria-label")).toBe("Table menu");
    expect(screen.getByTestId("back-link")).toBeTruthy();
    expect(screen.getByTestId("leave-table")).toBeTruthy();
    for (const id of ["key-chip", "topbar-lobby-balance", "open-settings", "header-account"]) expect(screen.queryByTestId(id)).toBeNull();
  });
});

describe("the stakes line", () => {
  it("shows the last six digits of the hand number and keeps the whole number for the title and the scripts", () => {
    render(bar({ state: tableState({ hand }) }));
    expect(screen.getByTestId("hand-number").textContent).toBe(HAND);
    expect(screen.getByTestId("hand-number").className).toContain("sr-only");
    const short = screen.getByText("827885");
    expect(short.getAttribute("aria-hidden")).toBe("true");
    expect(short.closest("[title]")?.getAttribute("title")).toBe(`Hand ${HAND}`);
  });

  it("says every status in plain words", () => {
    const words = (status: TableStatus, live: boolean): string => {
      const state: PublicTableState = tableState({ status, hand: live ? hand : null });
      const view = render(bar({ state }));
      const text = screen.getByTestId("table-status").textContent ?? "";
      view.unmount();
      return text;
    };
    expect(words("running", true)).toBe("Hand in play");
    expect(words("running", false)).toBe("Between hands");
    expect(words("idle", false)).toBe("Waiting for players");
    expect(words("starting", false)).toBe("Table opening");
    expect(words("halted", true)).toBe("Table halted");
    expect(words("stopped", false)).toBe("Table closed");
  });

  it("says Between hands while a finished hand's result is still on the table", () => {
    render(bar({ state: tableState({ status: "running", hand }), resultShowing: true }));
    expect(screen.getByTestId("table-status").textContent).toBe("Between hands");
  });
});
