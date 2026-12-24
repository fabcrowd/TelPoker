import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PublicTableState, VotesView } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown, api: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => <a href={p.href}>{p.children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: mocks.api, ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";
import { setDisplayChain } from "../../lib/unit";

// The amounts here are asserted in TEL: name a chain that shows TEL, or the page takes chips from the config.
setDisplayChain(731);

const ADDRESS = "0x00000000000000000000000000000000000000d4";
const noop = async (): Promise<void> => undefined;
const provider = { request: async ({ method }: { method: string }) => (method === "eth_chainId" ? "0x7e1" : "0x") };
const sessionOf = (username: string) => ({
  provider, me: { address: ADDRESS, profile: { username, country: "NL", memberSince: "2026-01-01" } }, meLoaded: true, account: ADDRESS, chainOk: true, wallet: 5n, lobby: 5n,
  decision: "ready", sessionKey: "0x" + "11".repeat(32), chain: { provider, reader: provider, config: CONFIG }, error: null, networkName: "Adiri", wallets: [],
  chooseWallet: () => undefined, signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
});
const base = tableState();
const VOTES: VotesView = { open: null, last: null, blinds: "open", nextBlinds: { smallBlind: "2000000000000000000", bigBlind: "4000000000000000000" }, botsOut: [] };
const withBot = (votes?: Partial<VotesView>): PublicTableState =>
  tableState({ houseBots: 1, seats: [...base.seats, { ...base.seats[1]!, seat: 2, username: "bot_ada", bot: true }], votes: { ...VOTES, ...votes } });
const open = (over = {}) => ({
  id: "v1", motion: { kind: "removeBot" as const, seat: 2 }, bot: "bot_ada", startedBy: "bob", voters: ["alice", "bob"], yes: ["bob"], no: [] as string[], needed: 2, endsAtMs: Date.now() + 20_000, ...over,
});
const send = vi.fn(() => true);

async function show(state: PublicTableState, username = "alice") {
  mocks.session = sessionOf(username);
  const set = (s: PublicTableState): void => void (mocks.socket = { connected: true, attempts: 0, authed: true, proving: false, state: s, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send, reconnect: vi.fn() });
  set(state);
  const view = render(<TablePage tableId={1} />);
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
  return (next: PublicTableState): void => {
    set(next);
    view.rerender(<TablePage tableId={1} />);
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  send.mockClear();
  mocks.api.mockImplementation(async () => ({ data: CONFIG, meta: undefined }));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("innerWidth", 1280);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a right-click on a bot", () => {
  it("opens a menu that starts the vote", async () => {
    await show(withBot());
    // fireEvent returns false when the browser's own menu was prevented.
    expect(fireEvent.contextMenu(screen.getByTestId("seat-2"), { clientX: 40, clientY: 50 })).toBe(false);
    fireEvent.click(screen.getByRole("menuitem", { name: "Vote to remove bot_ada" }));
    expect(send).toHaveBeenCalledWith({ type: "startVote", table: 1, motion: { kind: "removeBot", seat: 2 } });
    expect(screen.queryByTestId("bot-menu")).toBeNull();
  });

  it("does nothing special on a person's seat, or at a table without votes", async () => {
    const update = await show(withBot());
    expect(fireEvent.contextMenu(screen.getByTestId("seat-1"))).toBe(true);
    update({ ...withBot(), votes: undefined });
    expect(fireEvent.contextMenu(screen.getByTestId("seat-2"))).toBe(true);
    expect(screen.queryByTestId("bot-menu")).toBeNull();
    expect(screen.queryByTestId("drawer-tab-votes")).toBeNull();
  });

  it("closes on Escape and on a press elsewhere", async () => {
    await show(withBot());
    fireEvent.contextMenu(screen.getByTestId("seat-2"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("bot-menu")).toBeNull();
    fireEvent.contextMenu(screen.getByTestId("seat-2"));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId("bot-menu")).toBeNull();
  });

  it("closes when another bot takes that seat", async () => {
    const update = await show(withBot());
    fireEvent.contextMenu(screen.getByTestId("seat-2"));
    const other = withBot();
    update({ ...other, seats: other.seats.map((s) => (s.bot ? { ...s, username: "bot_lin" } : s)) });
    expect(screen.queryByTestId("bot-menu")).toBeNull();
  });

  it("tells a spectator to take a seat and sends nothing", async () => {
    await show(withBot(), "carol");
    fireEvent.contextMenu(screen.getByTestId("seat-2"));
    fireEvent.click(screen.getByTestId("bot-menu-remove"));
    expect(screen.getByTestId("bot-menu").textContent).toContain("Take a seat to vote.");
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "startVote" }));
  });
});

describe("the Votes tab", () => {
  it("shows the blinds before and after, and starts the vote", async () => {
    await show(withBot());
    expect(screen.getByTestId("blinds-now").textContent).toBe("1.00 / 2.00");
    expect(screen.getByTestId("blinds-next").textContent).toBe("2.00 / 4.00");
    fireEvent.click(screen.getByTestId("start-blinds-vote"));
    expect(send).toHaveBeenCalledWith({ type: "startVote", table: 1, motion: { kind: "raiseBlinds" } });
    fireEvent.click(screen.getByTestId("start-bot-vote-2"));
    expect(send).toHaveBeenCalledWith({ type: "startVote", table: 1, motion: { kind: "removeBot", seat: 2 } });
  });

  it("offers no raise at the limit, and nothing while a vote runs", async () => {
    const update = await show(withBot({ blinds: "max", nextBlinds: null }));
    expect(screen.queryByTestId("start-blinds-vote")).toBeNull();
    expect(screen.getByTestId("vote-blinds").textContent).toContain("as high as they can go");
    update(withBot({ open: open() }));
    expect((screen.getByTestId("start-blinds-vote") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("start-bot-vote-2") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the vote bar", () => {
  it("asks a voter for yes or no, and stops asking once they voted", async () => {
    const update = await show(withBot({ open: open() }));
    expect(screen.getByTestId("vote-bar").textContent).toContain("bob wants to remove bot_ada. 1 of 2 yes");
    fireEvent.click(screen.getByTestId("vote-no"));
    expect(send).toHaveBeenCalledWith({ type: "castVote", table: 1, voteId: "v1", yes: false });
    fireEvent.click(screen.getByTestId("vote-yes"));
    expect(send).toHaveBeenCalledWith({ type: "castVote", table: 1, voteId: "v1", yes: true });
    update(withBot({ open: open({ voters: ["alice", "bob", "dave"], yes: ["bob", "alice"], needed: 3 }) }));
    expect(screen.queryByTestId("vote-yes")).toBeNull();
    expect(screen.getByTestId("vote-count").textContent).toContain("you voted yes");
  });

  it("shows a spectator the vote without buttons", async () => {
    await show(withBot({ open: open() }), "carol");
    expect(screen.getByTestId("vote-bar")).toBeTruthy();
    expect(screen.queryByTestId("vote-yes")).toBeNull();
  });

  it("says how the vote ended for a few seconds, but not a vote from before the page opened", async () => {
    const last = { id: "v0", motion: { kind: "raiseBlinds" as const }, bot: null, passed: false, endedAtMs: 1 };
    const update = await show(withBot({ last }));
    expect(screen.queryByTestId("vote-bar")).toBeNull();
    update(withBot({ last: { ...last, id: "v1", passed: true } }));
    expect(screen.getByTestId("vote-bar").textContent).toBe("Vote passed. The blinds go up with the next hand.");
    act(() => void vi.advanceTimersByTime(8_100));
    expect(screen.queryByTestId("vote-bar")).toBeNull();
  });
});
