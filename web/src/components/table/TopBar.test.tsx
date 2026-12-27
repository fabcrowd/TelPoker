import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MyAccount, PublicTableState, TableStatus } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { PhoneCorners, TopBar, type TopBarProps } from "./TopBar";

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
    expect(screen.getByTestId("back-link").getAttribute("href")).toBe("/#tables");
    expect(screen.getByTestId("back-link").getAttribute("aria-label")).toBe("Back to the tables");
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

describe("the bar's sign-in on a table page", () => {
  it.each([
    ["a visitor", { me: null }, "header-sign-in", "/login?next=%2Ftable%2F7"],
    ["a player with no username", { me: { ...me, profile: null } as MyAccount }, null, "/welcome?next=%2Ftable%2F7"],
  ])("keeps the table for %s", (_name, props, id, href) => {
    render(bar({ ...props, returnTo: "/table/7" }));
    const link = id === null ? screen.getByRole("link", { name: "Finish setup" }) : screen.getByTestId(id);
    expect(link.getAttribute("href")).toBe(href);
  });
});

describe("the invite in the bar", () => {
  it("stands quietly beside the other tools on a wide window, also for a visitor", () => {
    render(bar({ me: null, lobby: null, seated: false }));
    const button = screen.getByTestId("topbar-invite");
    expect(button.textContent).toBe("Invite");
    expect(button.className).toContain("quiet");
    fireEvent.click(button);
    expect(screen.getByRole("dialog", { name: "Invite a friend to Table 1" })).toBeTruthy();
  });

  it.each([
    ["a narrow window", 390, {}],
    ["an upright phone", 1440, { phone: true }],
  ])("is not in the bar of %s", (_name, width, props) => {
    vi.stubGlobal("innerWidth", width);
    render(bar(props));
    expect(screen.queryByTestId("topbar-invite")).toBeNull();
  });
});

describe("the bar of an upright phone", () => {
  beforeEach(() => vi.stubGlobal("innerWidth", 390));

  it("has the name over the lobby balance, and Cashier and Leave table as buttons", () => {
    const onOpenCashier = vi.fn();
    const onLeave = vi.fn();
    render(bar({ phone: true, onOpenCashier, onLeave }));
    expect(screen.getByTestId("bar-lobby-balance").textContent).toContain("5.00");
    fireEvent.click(screen.getByTestId("open-cashier"));
    fireEvent.click(screen.getByTestId("leave-table"));
    expect([onOpenCashier.mock.calls.length, onLeave.mock.calls.length]).toEqual([1, 1]);
    // The menu and the chat stand on the corners of the felt instead (PhoneCorners).
    for (const id of ["toggle-drawer", "open-chat"]) expect(screen.queryByTestId(id)).toBeNull();
  });

  it("offers no Cashier to a visitor", () => {
    render(bar({ phone: true, onOpenCashier: () => {}, me: null, lobby: null, seated: false }));
    for (const id of ["open-cashier", "leave-table", "bar-lobby-balance"]) expect(screen.queryByTestId(id)).toBeNull();
  });

  it("puts a labeled Chat button with its badge and a Menu button on the felt", () => {
    const onToggle = vi.fn();
    const onToggleDrawer = vi.fn();
    render(<PhoneCorners drawerOpen={false} onToggleDrawer={onToggleDrawer} chat={{ open: false, unread: 3, onToggle }} />);
    const chat = screen.getByTestId("open-chat");
    expect(chat.textContent).toContain("Chat");
    expect(chat.getAttribute("aria-label")).toBe("Chat, 3 unread");
    fireEvent.click(chat);
    const menu = screen.getByTestId("toggle-drawer");
    expect([menu.textContent, menu.getAttribute("aria-label")]).toEqual(["Menu", "Table menu"]);
    fireEvent.click(menu);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggleDrawer).toHaveBeenCalledWith(true);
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
