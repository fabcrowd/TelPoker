// What a vote shows without the menu, what stands at the top of the Votes tab, and the host's controls.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { PublicTableState, VotesView } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import { PHONE_QUERY } from "../../lib/table/layout";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown, api: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => <a href={p.href}>{p.children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: mocks.api, ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";
import { setDisplayChain } from "../../lib/unit";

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
const VOTES: VotesView = { open: null, last: null, blinds: "open", nextBlinds: { smallBlind: "2000000000000000000", bigBlind: "4000000000000000000" }, botsOut: [], level: 0, canDouble: true };
const table = (votes?: Partial<VotesView>): PublicTableState =>
  tableState({ bots: { max: 5, wanted: 2, seats: [] }, seats: [...base.seats, { ...base.seats[1]!, seat: 2, username: "bot_ada", bot: true }], votes: { ...VOTES, ...votes } });
const open = (over = {}) => ({
  id: "v1", motion: { kind: "raiseBlinds" as const }, bot: null, startedBy: "bob", voters: ["alice", "bob"], yes: ["bob"], no: [] as string[], needed: 2, endsAtMs: Date.now() + 20_000, ...over,
});
const send = vi.fn(() => true);

/** `username` null: a visitor who has not signed in. */
async function show(state: PublicTableState, username: string | null = "alice", host = false) {
  mocks.session = username === null ? { ...sessionOf("x"), me: null, account: null, decision: null, sessionKey: null } : sessionOf(username);
  let seq = 0;
  const set = (s: PublicTableState, notice: string | null = null): void =>
    void (mocks.socket = { connected: true, attempts: 0, authed: true, host, proving: false, state: s, hole: null, result: null, notice, noticeCode: notice === null ? null : "REJECTED", noticeSeq: notice === null ? seq : ++seq, send, reconnect: vi.fn() });
  set(state);
  const view = render(<TablePage tableId={1} />);
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
  return (next: PublicTableState, notice: string | null = null, nowHost = host): void => {
    host = nowHost;
    set(next, notice);
    view.rerender(<TablePage tableId={1} />);
  };
}
const panel = () => screen.getByTestId("drawer-panel-votes");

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

describe("the reason at the top of the Votes tab", () => {
  it("shows a spectator no vote buttons, only what can be voted on and the way to a seat", async () => {
    await show(table(), "carol");
    expect(screen.getByTestId("vote-reason").textContent).toContain("Take a seat to vote.");
    expect(within(panel()).getByTestId("vote-take-seat")).toBeTruthy();
    for (const id of ["start-blinds-vote", "start-add-bot-vote", "start-bot-vote-2"]) expect(screen.queryByTestId(id)).toBeNull();
    expect(panel().textContent).toContain("bot_ada");
  });

  it("says that another vote is running, and how long a player must wait", async () => {
    const update = await show(table({ open: open() }));
    expect(screen.getByTestId("vote-reason").textContent).toContain("Another vote is running");
    update(table({ waits: [{ username: "alice", untilMs: Date.now() + 40_000 }] }));
    expect(screen.getByTestId("vote-reason").textContent).toContain("Wait 40 s before the next vote");
    expect((screen.getByTestId("start-blinds-vote") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("starting a vote", () => {
  it("answers at once, then shows the vote's card", async () => {
    const update = await show(table());
    fireEvent.click(screen.getByTestId("start-blinds-vote"));
    expect(screen.getByTestId("start-blinds-vote").textContent).toBe("Starting…");
    update(table({ open: open({ startedBy: "alice", yes: ["alice"] }) }));
    const card = screen.getByTestId("vote-card").textContent;
    for (const part of ["double the blinds", "You voted yes", "1 of 2 needed", "20 s"]) expect(card).toContain(part);
  });

  it("says why a start was refused, there", async () => {
    const update = await show(table());
    fireEvent.click(screen.getByTestId("start-blinds-vote"));
    update(table(), "Another vote is running. Wait until it ends.");
    expect(screen.getByTestId("vote-failed").textContent).toBe("Another vote is running. Wait until it ends.");
    expect(screen.getByTestId("start-blinds-vote").textContent).not.toBe("Starting…");
  });

  it("says what happened when the vote passed at once", async () => {
    const update = await show(table());
    fireEvent.click(screen.getByTestId("start-blinds-vote"));
    update(table({ last: { id: "v1", motion: { kind: "raiseBlinds" }, bot: null, passed: true, endedAtMs: 1, yes: 1, needed: 1 } }));
    expect(screen.getByTestId("vote-result").textContent).toBe("Passed: the blinds double with the next hand");
    expect(screen.queryByTestId("vote-failed")).toBeNull();
  });
});

describe("the notice on the table", () => {
  it("asks without the menu, marks the Votes tab, and tells the result for about 5 s", async () => {
    const update = await show(table({ open: open() }));
    const bar = screen.getByTestId("vote-bar");
    expect(bar.textContent).toContain("bob wants to double the blinds");
    expect(bar.textContent).toContain("1 of 2 needed");
    expect(screen.getByTestId("votes-badge")).toBeTruthy();
    fireEvent.click(screen.getByTestId("vote-yes"));
    expect(send).toHaveBeenCalledWith({ type: "castVote", table: 1, voteId: "v1", yes: true });
    update(table({ last: { id: "v1", motion: { kind: "raiseBlinds" }, bot: null, passed: false, endedAtMs: 1, yes: 1, needed: 2 } }));
    expect(screen.getByTestId("vote-bar").textContent).toBe("Not passed: 1 of 2 said yes");
    expect(screen.queryByTestId("votes-badge")).toBeNull();
    act(() => void vi.advanceTimersByTime(5_100));
    expect(screen.queryByTestId("vote-bar")).toBeNull();
  });

  it("names the new blinds on the bar, in the Votes tab and in the result", async () => {
    const update = await show(table());
    expect(screen.getByTestId("start-blinds-vote").textContent).toBe("Start a vote to double the blinds to 2.00 / 4.00");
    update(table({ open: open({ blinds: VOTES.nextBlinds }) }));
    expect(screen.getByTestId("vote-bar").textContent).toContain("bob wants to double the blinds to 2.00 / 4.00.");
    expect(screen.getByTestId("vote-card").textContent).toContain("bob wants to double the blinds to 2.00 / 4.00.");
    update(table({ blinds: "agreed", last: { id: "v1", motion: { kind: "raiseBlinds" }, bot: null, passed: true, endedAtMs: 1, yes: 2, needed: 2 } }));
    expect(screen.getByTestId("vote-bar").textContent).toBe("Passed: the blinds double to 2.00 / 4.00 with the next hand");
  });

  it("tells a seated player whom the vote began without why they have no buttons", async () => {
    const why = "This vote began before you joined.";
    const update = await show(table({ open: open({ voters: ["bob", "dave"], late: ["alice"] }) }));
    expect(screen.getByTestId("vote-bar").textContent).toContain(why);
    expect(screen.getByTestId("vote-card").textContent).toContain(why);
    expect(screen.queryByTestId("vote-yes")).toBeNull();
    update(table({ open: open() }));
    expect(screen.getByTestId("vote-bar").textContent).not.toContain(why);
  });

  it("says that the host's action ended the running vote", async () => {
    const update = await show(table({ open: open() }), "carol");
    update(table({ hostAct: { id: "h1", act: "lowerBlinds", bot: null, endedVote: true } }));
    expect(screen.getByTestId("vote-bar").textContent).toBe("The host changed the blinds, so the vote ended.");
    update(table({ hostAct: { id: "h2", act: "removeBot", bot: "bot_ada", endedVote: true } }));
    expect(screen.getByTestId("vote-bar").textContent).toBe("The host removed bot_ada, so the vote ended.");
  });

  it("tells everybody what the host did", async () => {
    const update = await show(table(), "carol");
    update(table({ hostAct: { id: "h1", act: "raiseBlinds", bot: null } }));
    expect(screen.getByTestId("vote-bar").textContent).toBe("The host doubled the blinds. It starts with the next hand.");
  });
});

describe("a hand interrupted by a restart", () => {
  it("says so where the page waits, counting down, and stops saying it when the hand is over", async () => {
    const update = await show({ ...table(), hand: null, recovering: { untilMs: Date.now() + 120_000 } });
    const line = () => screen.getByTestId("recovering-line").textContent;
    expect(line()).toBe("The last hand was interrupted. Bets are being returned, and play goes on in about 2 minutes.");
    act(() => void vi.advanceTimersByTime(90_000));
    expect(line()).toContain("in about 30 seconds.");
    act(() => void vi.advanceTimersByTime(60_000));
    expect(line()).toContain("in a moment.");
    update(table());
    expect(screen.queryByTestId("recovering-line")).toBeNull();
  });

  const waiting = (): PublicTableState => ({ ...table(), hand: null, recovering: { untilMs: Date.now() + 120_000 } });

  it("leaves a claimant the way to cancel", async () => {
    await show({ ...waiting(), claims: [{ seat: 2, username: "carol" }] } as PublicTableState, "carol");
    expect(screen.getByTestId("recovering-line")).toBeTruthy();
    expect(screen.getByTestId("seat-claim-cancel")).toBeTruthy();
  });

  it("leaves a signed-out visitor on a phone the sign-in", async () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === PHONE_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
    await show(waiting(), null);
    expect(screen.getByTestId("recovering-line")).toBeTruthy();
    expect(screen.getByTestId("connect-button")).toBeTruthy();
  });
});

describe("the host", () => {
  const sent = (a: object) => expect(send).toHaveBeenCalledWith({ type: "hostAct", table: 1, act: a });

  it("acts at once, seated or not, with a second tap for the blinds while people are seated", async () => {
    await show(table(), "carol", true);
    expect(screen.queryByTestId("vote-reason")).toBeNull();
    expect(screen.queryByTestId("start-blinds-vote")).toBeNull();
    fireEvent.click(screen.getByTestId("host-remove-2"));
    sent({ kind: "removeBot", seat: 2 });
    fireEvent.click(screen.getByTestId("host-add-bot"));
    sent({ kind: "addBot" });
    send.mockClear();
    fireEvent.click(screen.getByTestId("host-double"));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByTestId("host-double").textContent).toBe("Tap again to double the blinds");
    fireEvent.click(screen.getByTestId("host-double"));
    sent({ kind: "raiseBlinds", level: 0 });
  });

  it("sends one press once, until the table answers", async () => {
    const update = await show(table(), "carol", true);
    for (const id of ["host-add-bot", "host-add-bot", "host-remove-2", "host-remove-2"]) fireEvent.click(screen.getByTestId(id));
    expect(send).toHaveBeenCalledTimes(2);
    send.mockClear();
    fireEvent.click(screen.getByTestId("host-double"));
    fireEvent.click(screen.getByTestId("host-double"));
    fireEvent.click(screen.getByTestId("host-double"));
    fireEvent.click(screen.getByTestId("host-double"));
    expect(send).toHaveBeenCalledTimes(1);
    expect((screen.getByTestId("host-double") as HTMLButtonElement).disabled).toBe(true);
    const doubled = table({ level: 1, hostAct: { id: "h1", act: "raiseBlinds", bot: null } });
    update({ ...doubled, rules: { ...doubled.rules, bigBlind: "4000000000000000000" } });
    expect((screen.getByTestId("host-double") as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not double twice for four quick taps with the answer after the second", async () => {
    const update = await show(table(), "carol", true);
    const tap = () => fireEvent.click(screen.getByTestId("host-double"));
    const off = () => (screen.getByTestId("host-double") as HTMLButtonElement).disabled;
    tap();
    tap();
    // The answer: the level is agreed, the hand still runs with the old blinds.
    const agreed = table({ level: 1, hostAct: { id: "h1", act: "raiseBlinds", bot: null } });
    update(agreed);
    tap();
    tap();
    expect(send).toHaveBeenCalledTimes(1);
    expect(off()).toBe(true);
    // The new blinds are shown: a change starts again with its first tap.
    update({ ...agreed, rules: { ...agreed.rules, bigBlind: "4000000000000000000" } });
    expect(off()).toBe(false);
    tap();
    expect(screen.getByTestId("host-double").textContent).toBe("Tap again to double the blinds");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("loses the buttons and an open confirm step when the server says the host is one no more", async () => {
    const update = await show(table(), "carol", true);
    fireEvent.click(screen.getByTestId("host-double"));
    update(table(), null, false);
    for (const id of ["host-double", "host-add-bot", "host-remove-2"]) expect(screen.queryByTestId(id)).toBeNull();
    update(table(), null, true);
    expect(screen.getByTestId("host-double").textContent).toBe("Double the blinds");
    expect(send).not.toHaveBeenCalled();
  });

  it("forgets the first tap when the blinds change under it", async () => {
    const update = await show(table(), "carol", true);
    fireEvent.click(screen.getByTestId("host-double"));
    update(table({ level: 1 }));
    expect(screen.getByTestId("host-double").textContent).toBe("Double the blinds");
    expect(send).not.toHaveBeenCalled();
  });

  it("needs one tap when nobody else is seated, and can halve or go back to the start level", async () => {
    await show(tableState({ seats: [base.seats[0]!], votes: { ...VOTES, level: 2 } }), base.seats[0]!.username, true);
    fireEvent.click(screen.getByTestId("host-halve"));
    sent({ kind: "lowerBlinds", level: 2 });
    cleanup();
    await show(tableState({ seats: [base.seats[0]!], votes: { ...VOTES, level: 2 } }), base.seats[0]!.username, true);
    fireEvent.click(screen.getByTestId("host-reset"));
    sent({ kind: "resetBlinds", level: 2 });
  });

  it("removes a bot from the right-click menu", async () => {
    await show(table(), "carol", true);
    fireEvent.contextMenu(screen.getByTestId("seat-2"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove bot_ada" }));
    sent({ kind: "removeBot", seat: 2 });
  });
});
