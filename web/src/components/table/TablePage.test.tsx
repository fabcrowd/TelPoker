import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PublicTableState } from "@telcoinpoker/shared";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown, replace: vi.fn(), sessionArgs: [] as unknown[] }));
const apiConfig = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: async () => ({ data: apiConfig() ?? CONFIG, meta: undefined }), ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: (...args: unknown[]) => ((mocks.sessionArgs = args), mocks.session) }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";
import { setDisplayChain } from "../../lib/unit";

// The amounts here are asserted in TEL: name a chain that shows TEL, or the page takes chips from the config.
setDisplayChain(731);

const noop = async (): Promise<void> => undefined;
const base: WalletSession = {
  provider: null, me: null, meLoaded: true, account: null, chainOk: false, wallet: null, lobby: null, decision: null,
  sessionKey: null, chain: null, error: null, networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined,
  signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const seated: WalletSession = {
  ...base,
  provider: { request: async () => null },
  me: { address: ADDRESS, profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } as never },
  account: ADDRESS,
  chainOk: true, wallet: 5n, lobby: 5n, decision: "ready", sessionKey: null,
};
const readyKey = ("0x" + "11".repeat(32)) as `0x${string}`;

function setup(session: WalletSession, state: PublicTableState | null, socketExtra: Partial<TableSocket> = {}): void {
  mocks.session = session;
  mocks.socket = { connected: true, attempts: 0, authed: false, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: vi.fn(), reconnect: vi.fn(), ...socketExtra } satisfies TableSocket;
}

beforeEach(() => {
  mocks.replace.mockClear();
  apiConfig.mockReset();
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  setup(base, tableState());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TablePage", () => {
  it("renders the same markup on the server twice and holds the live table back until the browser has mounted", () => {
    setup(seated, tableState());
    const first = renderToString(<TablePage tableId={1} />);
    const later = renderToString(<TablePage tableId={1} />);
    expect(first).toBe(later);
    expect(first).toContain("Loading the table...");
    expect(first).not.toContain("to act");
  });

  it("tells the wallet session whether the server knew who is signed in", () => {
    const { unmount } = render(<TablePage tableId={1} meKnown={false} />);
    expect(mocks.sessionArgs[3]).toBe(false);
    unmount();
    render(<TablePage tableId={1} />);
    expect(mocks.sessionArgs[3]).toBe(true);
  });

  it("starts a spectator's drawer closed below 1700 px, and a signed-in player with a profile and no seat gets it open", () => {
    vi.stubGlobal("innerWidth", 1408);
    const { unmount } = render(<TablePage tableId={1} />);
    expect(screen.getByTestId("toggle-drawer").getAttribute("aria-expanded")).toBe("false");
    unmount();
    setup({ ...seated, me: { ...seated.me!, profile: { ...seated.me!.profile!, username: "carol" } } }, tableState());
    render(<TablePage tableId={1} />);
    expect(screen.getByTestId("toggle-drawer").getAttribute("aria-expanded")).toBe("true");
  });

  it("is a spectator view with no wallet: banner, trust facts and table, but no cashier, sit or exits", () => {
    render(<TablePage tableId={1} />);
    expect(screen.getByTestId("testnet-banner").textContent).toBe("Adiri testnet. Test TEL has no value.");
    const facts = screen.getByTestId("trust-note").textContent ?? "";
    for (const sentence of [
      "The operator can see live cards in v1.",
      "Every card becomes public after the hand settles.",
      "We never sell TEL.",
      "The session key moves TEL only between your lobby balance and tables.",
    ]) expect(facts).toContain(sentence);
    expect(screen.getByTestId("seat-0").textContent).toContain("alice");
    expect(screen.queryByTestId("cashier")).toBeNull();
    expect(screen.queryByTestId("exits")).toBeNull();
    expect(screen.queryByTestId("leave-table")).toBeNull();
    expect(screen.queryByTestId("sit-here-2")).toBeNull();
    expect(screen.getByTestId("connect-button")).toBeTruthy();
    expect(screen.getByTestId("connection-state").dataset.state).toBe("spectator");
  });

  it("never shows an address and never shows a card outside the board, own hole and receipt", () => {
    render(<TablePage tableId={1} />);
    expect(document.body.textContent).not.toMatch(/0x[0-9a-fA-F]{40}/);
    expect(document.querySelectorAll("[data-card]").length).toBe(0);
  });

  for (const status of ["starting", "idle", "running", "halted", "stopped"] as const) {
    it(`keeps every exit enabled for a seated player when the table is ${status}`, () => {
      setup(seated, tableState({ status, haltReason: status === "halted" ? "relayer reverted" : null }));
      render(<TablePage tableId={1} />);
      const exits = ["leave-table", "leave-direct", "void-hand", "force-exit"].map((id) => screen.getByTestId(id) as HTMLButtonElement);
      for (const b of exits) {
        expect(b.disabled).toBe(false);
        expect(b.dataset.exit).toBe("enabled");
      }
      expect(Boolean(screen.queryByTestId("table-halted"))).toBe(status === "halted");
      expect(screen.getByTestId("table-view").dataset.status).toBe(status);
    });
  }

  it("offers sit buttons only to a ready player who is not seated, even with the wallet on another network", () => {
    const carol = { ...seated, me: { ...seated.me!, profile: { ...seated.me!.profile!, username: "carol" } }, chainOk: false };
    setup(carol, tableState());
    render(<TablePage tableId={1} />);
    expect(screen.queryByTestId("sit-here-2")).toBeNull();
    cleanup();
    setup({ ...carol, sessionKey: readyKey }, tableState());
    render(<TablePage tableId={1} />);
    expect(screen.getByTestId("sit-here-2")).toBeTruthy();
    expect(screen.queryByTestId("exits")).toBeNull();
    expect(screen.getByTestId("switch-network")).toBeTruthy();
    expect(screen.getByTestId("connection-state").dataset.state).toBe("wrong-network");
  });

  const lastHand = { handId: "4", voided: false, board: [], rake: "0", uncalled: "0", seats: [{ seat: 1, bot: true, username: "bot_kay", folded: false, hole: null, committed: "1", payout: "400" }], pots: [{ amount: "400", winners: [{ seat: 1, amount: "400" }] }] };

  it("shows nothing of the last hand on a table where nobody is seated", () => {
    setup(base, tableState({ seats: [], status: "idle", lastResult: lastHand }), { result: lastHand });
    render(<TablePage tableId={1} />);
    expect(screen.getByTestId("turn-indicator").textContent).toBe("No one is seated yet.");
    expect(screen.queryByTestId("result-line")).toBeNull();
    expect(screen.getByTestId("table-view").querySelector(".tp-inlay.is-final")).toBeNull();
    expect(screen.getByTestId("result-panel").dataset.hand).toBe("4");
  });

  it("keeps the last hand's result while somebody is still seated", () => {
    setup(base, tableState({ lastResult: lastHand }), { result: lastHand });
    render(<TablePage tableId={1} />);
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Hand complete.");
    expect(screen.getByTestId("result-line")).toBeTruthy();
  });

  const onlyMe = (lastResult: typeof lastHand | null) => tableState({ seats: [tableState().seats[0]!], status: "idle", lastResult });

  it("shows nothing of a hand that settled before a player who sits alone opened the page", () => {
    setup(seated, onlyMe(lastHand));
    render(<TablePage tableId={1} />);
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Waiting for the next hand.");
    expect(screen.queryByTestId("result-line")).toBeNull();
    expect(screen.queryByTestId("hand-summary")).toBeNull();
    expect(screen.getByTestId("event-region").textContent).not.toContain("bot_kay");
    expect(screen.getByTestId("result-panel").dataset.hand).toBe("4");
  });

  it("keeps a hand that settled while the page was open after the other seat empties", () => {
    setup(seated, tableState());
    const view = render(<TablePage tableId={1} />);
    setup(seated, tableState({ lastResult: lastHand }), { result: lastHand });
    view.rerender(<TablePage tableId={1} />);
    setup(seated, onlyMe(lastHand), { result: lastHand });
    view.rerender(<TablePage tableId={1} />);
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Hand complete.");
    expect(screen.getByTestId("result-line").textContent).toContain("bot_kay");
  });

  const myHand = { ...lastHand, seats: [{ seat: 0, bot: false, username: "alice", folded: false, hole: [1, 2] as [number, number], shown: [false, false] as [boolean, boolean], committed: "1", payout: "400" }], pots: [{ amount: "400", winners: [{ seat: 0, amount: "400" }] }] };

  it("still offers to show my last hand when I open the page again and sit alone", () => {
    setup(seated, onlyMe(myHand as never), { result: null, authed: true });
    render(<TablePage tableId={1} />);
    expect(screen.queryByTestId("result-line")).toBeNull();
    expect(screen.getAllByTestId("show-cards")).toHaveLength(1);
    expect(screen.getByTestId("own-hole").contains(screen.getByTestId("show-cards"))).toBe(true);
  });

  it("offers it once when the result is on display", () => {
    setup(seated, tableState({ lastResult: myHand as never }), { result: myHand as never, authed: true });
    render(<TablePage tableId={1} />);
    expect(screen.getByTestId("result-line")).toBeTruthy();
    expect(screen.getAllByTestId("show-cards")).toHaveLength(1);
    expect(screen.getByTestId("own-hole").contains(screen.getByTestId("show-cards"))).toBe(true);
    expect(screen.getByTestId("action-band").contains(screen.getByTestId("show-cards"))).toBe(false);
  });

  it("offers nothing to show for a stranger's old hand", () => {
    setup(seated, onlyMe(lastHand), { authed: true });
    render(<TablePage tableId={1} />);
    expect(screen.queryByTestId("result-line")).toBeNull();
    expect(screen.queryByTestId("show-cards")).toBeNull();
  });

  it("offers a practice hand beside the sign-in prompt to a visitor without a wallet, not on a phone", () => {
    render(<TablePage tableId={1} />);
    expect(screen.getByRole("link", { name: "Try a practice hand" }).getAttribute("href")).toBe("/practice");
    cleanup();
    setup(seated, tableState());
    render(<TablePage tableId={1} />);
    expect(screen.queryByRole("link", { name: "Try a practice hand" })).toBeNull();
  });

  it("keeps the hand number, pot, turn line and wallet balances readable by test id", async () => {
    setup({ ...seated, wallet: 12345678901234567890n, lobby: 5n * 10n ** 18n }, tableState());
    render(<TablePage tableId={1} />);
    expect(screen.getByTestId("hand-number").textContent).toBe("none");
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Waiting for the next hand.");
    expect((await screen.findByTestId("lobby-balance")).textContent).toBe("5.0000");
    expect(screen.getByTestId("wallet-balance").textContent).toBe("12.3456");
  });
});

describe("Cashier defaults and stage text", () => {
  it("starts the Add TEL field at twice the table's largest buy-in and states the range", async () => {
    setup({ ...seated, wallet: 10n ** 21n }, tableState());
    render(<TablePage tableId={1} />);
    await vi.waitFor(() => expect((screen.getByTestId("add-tel-amount") as HTMLInputElement).value).toBe("400"));
    expect(screen.getByTestId("buy-in-range").textContent).toContain("40.00 to 200.00 TEL");
  });

  it("says what each hand stage is while no seat has the turn", () => {
    const hand = (stage: "opening" | "seeds" | "dealing" | "betting" | "settling") => ({ handId: "9", stage, buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: null });
    const want = { opening: "Opening the hand", seeds: "Waiting for players' seeds", dealing: "Dealing", betting: "Dealing", settling: "Settling the hand on the chain" } as const;
    for (const [stage, text] of Object.entries(want)) {
      setup(seated, tableState({ hand: hand(stage as keyof typeof want) }));
      render(<TablePage tableId={1} />);
      expect(screen.getByTestId("turn-indicator").textContent).toContain(text);
      cleanup();
    }
  });
});


describe("prompts that open by themselves", () => {
  const noProfile: WalletSession = { ...seated, me: { address: ADDRESS, profile: null } as never, decision: null };

  it("sends a signed-in player with no profile to /welcome and back to this table, and shows the step in the action area", () => {
    setup(noProfile, tableState());
    render(<TablePage tableId={3} />);
    expect(mocks.replace).toHaveBeenCalledTimes(1);
    expect(mocks.replace).toHaveBeenCalledWith("/welcome?next=%2Ftable%2F3");
    expect(screen.getByTestId("pick-username-bar").textContent).toContain("Pick a username to sit at this table.");
    expect((screen.getByTestId("pick-username") as HTMLAnchorElement).getAttribute("href")).toBe("/welcome?next=%2Ftable%2F3");
    expect(screen.queryByTestId("sit-here-2")).toBeNull();
  });

  it("does not redirect a player who has a profile, or a spectator", () => {
    render(<TablePage tableId={1} />);
    cleanup();
    setup(seated, tableState());
    render(<TablePage tableId={1} />);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("opens the renewal prompt for an expired key, sends nothing on its own, and sends the transaction only when the button is pressed", async () => {
    const sent: string[] = [];
    const provider = { request: async ({ method }: { method: string }) => (void sent.push(method), method === "eth_chainId" ? "0x7e1" : method === "eth_getCode" ? "0x6080" : "0x" + "ab".repeat(32)) };
    const chain = { provider, reader: provider, config: CONFIG };
    setup({ ...seated, provider, chain, decision: "expired", sessionKey: null }, tableState());
    render(<TablePage tableId={1} />);
    const prompt = await screen.findByTestId("session-key-prompt");
    expect(prompt.textContent).toContain("needs renewing");
    expect(sent).not.toContain("eth_sendTransaction");
    screen.getByTestId("prompt-renew-key").click();
    await vi.waitFor(() => expect(sent).toContain("eth_sendTransaction"));
  });

  it("for the first-time key says that Add TEL authorizes it, and its button only opens the cashier", async () => {
    setup({ ...seated, decision: "first-time", sessionKey: null }, tableState());
    render(<TablePage tableId={1} />);
    const prompt = await screen.findByTestId("session-key-prompt");
    expect(prompt.textContent).toContain("Press Add TEL, then confirm in your wallet.");
    expect(screen.getByTestId("prompt-open-cashier").textContent).toBe("Add TEL");
    expect(screen.queryByTestId("prompt-renew-key")).toBeNull();
  });

  it("shows no key prompt when the key is ready", () => {
    setup(seated, tableState());
    render(<TablePage tableId={1} />);
    expect(screen.queryByTestId("session-key-prompt")).toBeNull();
  });
});

describe("server refusals carry an action", () => {
  it("NO_PROFILE offers Pick a username that returns to this table", () => {
    setup({ ...seated, decision: "ready" }, tableState(), { notice: "Claim a username before you sit down.", noticeCode: "NO_PROFILE" });
    render(<TablePage tableId={2} />);
    expect((screen.getByTestId("notice-pick-username") as HTMLAnchorElement).getAttribute("href")).toBe("/welcome?next=%2Ftable%2F2");
  });

  it("NOT_AUTHENTICATED with a key that needs renewal offers Renew session key", () => {
    setup({ ...seated, decision: "mismatch", sessionKey: null }, tableState(), { notice: "Prove your session key first.", noticeCode: "NOT_AUTHENTICATED" });
    render(<TablePage tableId={1} />);
    expect(screen.getByTestId("notice-renew-key").textContent).toBe("Renew session key");
  });

  it("NOT_AUTHENTICATED or AUTH_FAILED with a ready key re-sends the auth by reconnecting", () => {
    const reconnect = vi.fn();
    for (const code of ["NOT_AUTHENTICATED", "AUTH_FAILED"] as const) {
      setup(seated, tableState(), { notice: "x", noticeCode: code, reconnect });
      render(<TablePage tableId={1} />);
      screen.getByTestId("notice-reprove").click();
      cleanup();
    }
    expect(reconnect).toHaveBeenCalledTimes(2);
  });

  it("REMOVED offers OK, which closes that notice and not a later one", () => {
    const removed = { notice: "You were removed from the table.", noticeCode: "REMOVED" as const };
    setup(base, tableState(), { ...removed, noticeSeq: 1 });
    const view = render(<TablePage tableId={1} />);
    expect(screen.getByTestId("table-notice").textContent).toContain(removed.notice);
    const ok = screen.getByTestId("notice-dismiss");
    expect(ok.textContent).toBe("OK");
    expect(ok.getAttribute("aria-label")).toBe("Close this notice");
    fireEvent.click(ok);
    expect(screen.queryByTestId("table-notice")).toBeNull();
    setup(base, tableState(), { ...removed, noticeSeq: 2 });
    view.rerender(<TablePage tableId={1} />);
    expect(screen.getByTestId("table-notice").textContent).toContain(removed.notice);
    expect(screen.getByTestId("notice-dismiss")).toBeTruthy();
  });

  it("another refusal has no OK button", () => {
    setup(base, tableState(), { notice: "That seat is taken.", noticeCode: "REJECTED", noticeSeq: 1 });
    render(<TablePage tableId={1} />);
    expect(screen.getByTestId("table-notice").textContent).toContain("That seat is taken.");
    expect(screen.queryByTestId("notice-dismiss")).toBeNull();
  });
});

describe("reference parity chrome", () => {
  const result = { handId: "4", voided: false, board: [], rake: "0", uncalled: "0", seats: [{ seat: 0, username: "alice", folded: false, hole: null, committed: "0", payout: "0" }] };

  it("shows a Receipt chip when a result is on the felt and the drawer is closed", () => {
    vi.stubGlobal("innerWidth", 1280);
    setup({ ...seated, keyExpiry: BigInt(Math.floor(Date.now() / 1000) + 3 * 86400 + 5 * 3600) }, tableState({ lastResult: result as never }), { result: result as never });
    render(<TablePage tableId={1} />);
    expect(screen.queryByTestId("receipt-chip")).not.toBeNull();
    expect(screen.getByTestId("key-chip").getAttribute("title")).toMatch(/^Session key 3d (4|5)h$/);
    expect(screen.getByTestId("open-settings")).toBeTruthy();
    expect(screen.getByTestId("toggle-drawer").textContent).toBe("Cashier");
  });
});

describe("house bots and unknown tables", () => {
  const BOTS_LINE = /bots join when you sit/i;

  it("tells an unseated visitor that bots join, only at a table that has them", () => {
    setup(base, tableState({ houseBots: 2 }));
    render(<TablePage tableId={1} />);
    expect(screen.getByText(BOTS_LINE)).toBeTruthy();
    cleanup();
    setup(base, tableState());
    render(<TablePage tableId={1} />);
    expect(screen.queryByText(BOTS_LINE)).toBeNull();
  });

  it("says nothing about joining bots to a seated player", () => {
    setup(seated, tableState({ houseBots: 2 }));
    render(<TablePage tableId={1} />);
    expect(screen.queryByText(BOTS_LINE)).toBeNull();
  });

  it("says that there is no such table, with a way back to the lobby", () => {
    setup(base, null, { notice: "No such table.", noticeCode: "UNKNOWN_TABLE", noticeSeq: 1 });
    render(<TablePage tableId={7} />);
    const missing = screen.getByTestId("no-such-table");
    expect(missing.textContent).toContain("There is no table 7");
    // The bar's table name is the page's one heading of level 1.
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Table 7"]);
    expect(screen.getByRole("heading", { level: 2, name: "There is no table 7" })).toBeTruthy();
    expect(missing.querySelector("a")?.getAttribute("href")).toBe("/#tables");
    expect(screen.queryByTestId("table-notice")).toBeNull();
    expect(screen.queryByTestId("table-loading")).toBeNull();
    expect(screen.queryByTestId("connect-button")).toBeNull();
  });

  it("says the same from the service's table list, before the socket answers", async () => {
    apiConfig.mockReturnValue({ ...CONFIG, tables: [{ table: 1, rules: tableState().rules }] });
    setup(base, null);
    render(<TablePage tableId={2} />);
    expect(await screen.findByTestId("no-such-table")).toBeTruthy();
  });
});
