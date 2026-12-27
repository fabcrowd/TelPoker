// Out of chips: the held seat's popup and bar, the auto top up setting, and the one buy-in behind both.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chainOf, CONFIG, fakeProvider, tableState } from "../../lib/table/fixtures";
import { PHONE_QUERY } from "../../lib/table/layout";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: async () => ({ data: CONFIG, meta: undefined }), ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";
import { TOPPING_UP_TEXT, UNFINISHED_TEXT } from "./useTopUp";
import { setDisplayChain } from "../../lib/unit";

// The amounts here are asserted in TEL: name a chain that shows TEL, or the page takes chips from the config.
setDisplayChain(731);

const noop = async (): Promise<void> => undefined;
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const TEL = 10n ** 18n;
const NOW = 1_700_000_000_000;
const session: WalletSession = {
  provider: { request: async () => null }, me: { address: ADDRESS, profile: { username: "carol", country: "NL", memberSince: "2026-01-01" } as never },
  meLoaded: true, account: ADDRESS, chainOk: true, wallet: 5n, lobby: 1000n * TEL, decision: "ready", sessionKey: `0x${"11".repeat(32)}`,
  chain: null, error: null, networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined, signIn: noop,
  ensureChain: async () => true, switchChain: noop, refresh: noop,
};
const seats = tableState().seats;
const carol = { ...seats[0]!, seat: 2, username: "carol", inHand: false };
const hold = { seat: 2, username: "carol", untilMs: NOW + 60_000 };
/** alice and bob sit; seat 2 is free and held for carol, who is me. */
const held = (over: Partial<PublicTableState> = {}): PublicTableState => tableState({ holds: [hold], ...over });

const send = vi.fn((_message: object) => true);
function socketOf(state: PublicTableState, extra: Partial<TableSocket> = {}): TableSocket {
  return { connected: true, attempts: 0, authed: true, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send, reconnect: vi.fn(), ...extra };
}
const sent = (type: string): object[] => send.mock.calls.map(([m]) => m as { type: string }).filter((m) => m.type === type);
const wait = async (ms = 0): Promise<void> => void (await act(async () => void (await vi.advanceTimersByTimeAsync(ms))));
const query = (id: string): HTMLElement | null => screen.queryByTestId(id);
const text = (id: string): string | null => screen.getByTestId(id).textContent;

let view: ReturnType<typeof render>;
async function show(state: PublicTableState = held()): Promise<void> {
  mocks.socket = socketOf(state);
  view = render(<TablePage tableId={1} />);
  await wait();
}
async function next(state: PublicTableState, extra: Partial<TableSocket> = {}): Promise<void> {
  mocks.socket = socketOf(state, extra);
  view.rerender(<TablePage tableId={1} />);
  await wait();
}
async function press(id: string): Promise<void> {
  fireEvent.click(screen.getByTestId(id));
  await wait();
}
const autoOn = (): void => localStorage.setItem("tp-table-settings", JSON.stringify({ autoTopUp: true }));
const settings = (): object => JSON.parse(localStorage.getItem("tp-table-settings") ?? "{}") as object;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("innerWidth", 1280);
  localStorage.clear();
  send.mockClear();
  mocks.session = session;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("when the popup shows", () => {
  it("for a seat held for me, counting down", async () => {
    await show();
    expect(text("top-up-panel")).toContain("You are out of chips");
    expect(text("top-up-panel")).toContain("Your seat is held for you for 1:00.");
    await wait(15_000);
    expect(text("top-up-countdown")).toBe("0:45");
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["without holds in the state", tableState()],
    ["for a hold of another player", held({ holds: [{ ...hold, username: "dan" }] })],
    ["while I am seated", held({ seats: [...seats, carol] })],
    ["while my buy-in is on its way", held({ pending: [{ kind: "buyIn", username: "carol", seat: 2 }] as never })],
  ])("not %s", async (_, state) => {
    autoOn();
    await show(state);
    for (const id of ["top-up-panel", "top-up-open", "top-up-status"]) expect(query(id)).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  // `untilMs` is the server's clock: a device clock that runs fast reads a listed hold as over.
  it("counts the hold's length from when it first saw it, once, when the device clock says the time is over", async () => {
    await show(held({ holds: [{ ...hold, untilMs: NOW - 30_000 }] }));
    expect(text("top-up-countdown")).toBe("1:00");
    await wait(15_000);
    await next(held({ holds: [{ ...hold, untilMs: NOW - 30_000 }] }));
    expect(text("top-up-countdown")).toBe("0:45");
    await wait(45_000);
    for (const id of ["top-up-panel", "top-up-open"]) expect(query(id)).toBeNull();
  });

  it("goes away by itself when the time is over, even if the state is late", async () => {
    await show();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await wait(60_000);
    for (const id of ["top-up-panel", "top-up-open"]) expect(query(id)).toBeNull();
  });
});

describe("Top up", () => {
  it("sends one buy-in for the held seat with the chosen amount, and no leave", async () => {
    await show();
    fireEvent.change(screen.getByTestId("sit-amount"), { target: { value: "60" } });
    await press("top-up-confirm");
    expect(sent("buyIn")).toEqual([expect.objectContaining({ seat: 2, amount: (60n * TEL).toString() })]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(query("top-up-panel")).toBeNull();
    expect(text("top-up-status")).toBe(TOPPING_UP_TEXT);
    expect(screen.queryByTestId("sit-here-2")).toBeNull();
    expect(localStorage.getItem("tp-buy-in-1")).toBe((60n * TEL).toString());
    await next(held({ seats: [...seats, carol], holds: [] }));
    expect(query("top-up-status")).toBeNull();
  });

  it("saves the Auto top up checkbox when the buy-in was sent", async () => {
    await show();
    fireEvent.click(screen.getByTestId("top-up-auto"));
    await press("top-up-confirm");
    expect(settings()).toMatchObject({ autoTopUp: true });
  });

  it.each([["short", 5n * TEL], ["unknown", null]])("sends nothing while the lobby balance is %s", async (_, lobby) => {
    mocks.session = { ...session, lobby };
    await show();
    await press("top-up-confirm");
    expect(send).not.toHaveBeenCalled();
    expect(query("top-up-panel")).not.toBeNull();
  });

  it("keeps the way back after Open the cashier", async () => {
    mocks.session = { ...session, lobby: 5n * TEL };
    await show();
    await press("sit-open-cashier");
    expect(query("top-up-panel")).toBeNull();
    await press("top-up-open");
    expect(query("top-up-panel")).not.toBeNull();
  });

  it("stops on a notice, and only a new press sends again", async () => {
    await show();
    await press("top-up-confirm");
    await next(held(), { notice: "That seat is taken.", noticeCode: "REJECTED", noticeSeq: 1 });
    expect(query("top-up-status")).toBeNull();
    expect(query("top-up-open")).not.toBeNull();
    await wait(10_000);
    expect(sent("buyIn")).toHaveLength(1);
  });

  it("stops when nothing could be sent", async () => {
    await show();
    send.mockReturnValueOnce(false);
    await press("top-up-confirm");
    expect(query("top-up-status")).toBeNull();
    expect(query("top-up-open")).not.toBeNull();
  });

  it("gives up after 60 s", async () => {
    await show(held({ holds: [{ ...hold, untilMs: NOW + 120_000 }] }));
    await press("top-up-confirm");
    await wait(60_000);
    expect(text("top-up-status")).toBe(UNFINISHED_TEXT);
    expect(sent("buyIn")).toHaveLength(1);
  });
});

describe("on a phone with the wallet on another network", () => {
  it("keeps the switch button while the top-up bar stands in the action area", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === PHONE_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
    vi.stubGlobal("innerWidth", 390);
    mocks.session = { ...session, chainOk: false };
    await show();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await wait();
    expect(query("top-up-open")).not.toBeNull();
    expect(query("switch-network")).not.toBeNull();
  });
});

describe("Leave seat", () => {
  it("releases the seat and closes the popup, without a signature", async () => {
    await show();
    await press("top-up-leave");
    expect(send.mock.calls).toEqual([[{ type: "releaseSeat", table: 1 }]]);
    for (const id of ["top-up-panel", "top-up-open"]) expect(query(id)).toBeNull();
  });

  it("is not what Escape does: the bar stays, counts down, and reopens or releases", async () => {
    await show();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await wait(10_000);
    expect(query("top-up-panel")).toBeNull();
    expect(screen.getByTestId("action-band").textContent).toContain("Your seat is held for 0:50.");
    expect(send).not.toHaveBeenCalled();
    await press("top-up-open");
    expect(query("top-up-panel")).not.toBeNull();
    fireEvent.click(screen.getByTestId("sit-backdrop"));
    await press("top-up-leave");
    expect(sent("releaseSeat")).toHaveLength(1);
  });
});

describe("the remembered amount", () => {
  it("is where the popup starts, and a bad stored value falls back to the smallest buy-in", async () => {
    localStorage.setItem("tp-buy-in-1", (75n * TEL).toString());
    await show();
    expect((screen.getByTestId("sit-amount") as HTMLInputElement).value).toBe("75");
    cleanup();
    localStorage.setItem("tp-buy-in-1", "lots");
    await show();
    expect((screen.getByTestId("sit-amount") as HTMLInputElement).value).toBe("40");
  });

  it("is written when I sit", async () => {
    await show(tableState());
    fireEvent.click(screen.getByTestId("sit-here-2"));
    await press("sit-confirm");
    expect(localStorage.getItem("tp-buy-in-1")).toBe(tableState().rules.minBuyIn);
  });
});

describe("auto top up", () => {
  it("buys in by itself, once for the hold, without the popup", async () => {
    autoOn();
    localStorage.setItem("tp-buy-in-1", (75n * TEL).toString());
    await show();
    expect(query("top-up-panel")).toBeNull();
    expect(sent("buyIn")).toEqual([expect.objectContaining({ seat: 2, amount: (75n * TEL).toString() })]);
    expect(text("top-up-status")).toBe(TOPPING_UP_TEXT);
    await next(held(), { notice: "Refused.", noticeCode: "REJECTED", noticeSeq: 1 });
    await wait(10_000);
    expect(sent("buyIn")).toHaveLength(1);
    expect(query("top-up-open")).not.toBeNull();
  });

  it("buys in once on a device whose clock is 90 s past the hold's time", async () => {
    autoOn();
    const late = held({ holds: [{ ...hold, untilMs: NOW - 90_000 }] });
    await show(late);
    await next(late);
    expect(sent("buyIn")).toEqual([expect.objectContaining({ seat: 2 })]);
  });

  it("waits for the lobby balance to be known", async () => {
    autoOn();
    mocks.session = { ...session, lobby: null };
    await show();
    expect(query("top-up-panel")).toBeNull();
    expect(send).not.toHaveBeenCalled();
    mocks.session = session;
    await next(held());
    expect(sent("buyIn")).toHaveLength(1);
  });

  it("shows the popup and sends nothing when the lobby is short, also after it is filled", async () => {
    autoOn();
    mocks.session = { ...session, lobby: 5n * TEL };
    await show();
    expect(screen.getByTestId("sit-shortfall")).toBeTruthy();
    expect((screen.getByTestId("top-up-auto") as HTMLInputElement).checked).toBe(true);
    mocks.session = session;
    await next(held());
    expect(query("top-up-panel")).not.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("after I pressed a way of leaving", () => {
  it("shows no popup for the hold, sends no buy-in with auto on, and gives the seat up", async () => {
    autoOn();
    await show(tableState({ seats: [...seats, carol], holds: [] }));
    await press("leave-table");
    send.mockClear();
    await next(held());
    for (const id of ["top-up-panel", "top-up-open", "top-up-status"]) expect(query(id)).toBeNull();
    expect(send.mock.calls).toEqual([[{ type: "releaseSeat", table: 1 }]]);
  });

  const dealt = (handId: string): PublicTableState =>
    tableState({ seats: [...seats, { ...carol, inHand: true }], hand: { handId, stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: null } });
  /** A wallet on the right chain; `send` answers its transaction prompt. */
  const walletThat = (send: () => unknown) => ({
    request: async ({ method }: { method: string }) => (method === "eth_chainId" ? "0x7e1" : method === "eth_sendTransaction" ? send() : method === "eth_getCode" ? "0x60" : null),
  });
  const sends = (): string => `0x${"22".repeat(32)}`;
  const withChain = (): void => {
    mocks.session = { ...session, chain: chainOf(fakeProvider({ openHand: 0n, phase: 0 })), provider: walletThat(sends) };
  };
  const notSent = async (): Promise<void> => {
    send.mockReturnValueOnce(false);
    await press("leave-table");
  };

  it.each([
    ["Leave from my wallet, then a later hand", async (): Promise<void> => press("leave-direct"), false],
    ["Leave from my wallet, then a later hand, auto on", async (): Promise<void> => press("leave-direct"), true],
    ["a Leave that was not sent", notSent, false],
    ["a Leave that was not sent, auto on", notSent, true],
  ])("is not held against a later bust: %s", async (name, leave, auto) => {
    if (auto) autoOn();
    withChain();
    await show(tableState({ seats: [...seats, carol], holds: [] }));
    await leave();
    // A Leave that was not sent is forgotten at once, so no later hand is needed.
    if (leave !== notSent) await next(dealt("10"));
    send.mockClear();
    await next(held());
    expect(sent("releaseSeat")).toHaveLength(0);
    if (auto) expect(sent("buyIn")).toHaveLength(1);
    else expect(query("top-up-panel")).not.toBeNull();
  });

  it.each([
    ["Leave from my wallet", "leave-direct"],
    ["Force exit", "force-exit"],
  ])("is not held against a bust in the same hand when the wallet refused %s", async (_, button) => {
    // The chain cannot be read, so Force exit stays usable; the wallet is on the right chain and refuses the prompt.
    const chain = chainOf({ request: async () => Promise.reject(new Error("unreadable")) });
    const asked = vi.fn(() => {
      throw Object.assign(new Error("User rejected the request."), { code: 4001 });
    });
    mocks.session = { ...session, chain, provider: walletThat(asked) };
    await show(dealt("9"));
    await press(button);
    await wait(20_000);
    expect(asked).toHaveBeenCalledTimes(1);
    send.mockClear();
    await next(held());
    expect(sent("releaseSeat")).toHaveLength(0);
    expect(query("top-up-panel")).not.toBeNull();
  });

  it("gives the seat up after a wallet leave that was sent, though a Force exit in the same hand was refused", async () => {
    let prompts = 0;
    const chain = chainOf({ request: async () => Promise.reject(new Error("unreadable")) });
    const secondRefused = () => {
      if (++prompts > 1) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
      return sends();
    };
    mocks.session = { ...session, chain, provider: walletThat(secondRefused) };
    await show(dealt("9"));
    await press("leave-direct");
    await press("force-exit");
    await wait(20_000);
    expect(prompts).toBe(2);
    send.mockClear();
    await next(held());
    expect(send.mock.calls).toEqual([[{ type: "releaseSeat", table: 1 }]]);
  });

  it("keeps a Leave sent while the wallet prompt was open, when that prompt is then refused", async () => {
    autoOn();
    const chain = chainOf({ request: async () => Promise.reject(new Error("unreadable")) });
    let refuse: (cause: Error) => void = () => undefined;
    const open = vi.fn(() => new Promise((_, reject) => void (refuse = reject)));
    mocks.session = { ...session, chain, provider: walletThat(open) };
    await show(dealt("9"));
    await press("leave-direct");
    await wait(1_000);
    expect(open).toHaveBeenCalledTimes(1);
    await press("leave-table");
    expect(sent("leave")).toHaveLength(1);
    refuse(Object.assign(new Error("User rejected the request."), { code: 4001 }));
    await wait(20_000);
    send.mockClear();
    await next(held());
    expect(send.mock.calls).toEqual([[{ type: "releaseSeat", table: 1 }]]);
    for (const id of ["top-up-panel", "top-up-open", "top-up-status"]) expect(query(id)).toBeNull();
  });

  it("forgets both presses when a second one is turned away and the open prompt is then refused", async () => {
    const chain = chainOf({ request: async () => Promise.reject(new Error("unreadable")) });
    let refuse: (cause: Error) => void = () => undefined;
    let prompts = 0;
    const prompt = () => {
      if (++prompts > 1) throw Object.assign(new Error("Request already pending."), { code: -32002 });
      return new Promise((_, reject) => void (refuse = reject));
    };
    mocks.session = { ...session, chain, provider: walletThat(prompt) };
    await show(dealt("9"));
    await press("leave-direct");
    await wait(1_000);
    await press("leave-direct");
    await wait(20_000);
    expect(prompts).toBe(2);
    refuse(Object.assign(new Error("User rejected the request."), { code: 4001 }));
    await wait(20_000);
    send.mockClear();
    await next(held());
    expect(sent("releaseSeat")).toHaveLength(0);
    expect(query("top-up-panel")).not.toBeNull();
  });

  it("holds for the hand it was pressed in", async () => {
    await show(dealt("9"));
    await press("leave-table");
    await next(dealt("9"));
    send.mockClear();
    await next(held());
    expect(query("top-up-panel")).toBeNull();
    expect(send.mock.calls).toEqual([[{ type: "releaseSeat", table: 1 }]]);
  });

  it("is forgotten once I take a seat again", async () => {
    await show(tableState({ seats: [...seats, carol], holds: [] }));
    await press("leave-table");
    await next(tableState());
    await next(tableState({ seats: [...seats, carol], holds: [] }));
    await next(held());
    expect(query("top-up-panel")).not.toBeNull();
  });
});

describe("auto top up switched on while the popup is open", () => {
  it("in another tab: this hold still asks, and nothing is sent without a press", async () => {
    await show();
    expect(query("top-up-panel")).not.toBeNull();
    autoOn();
    await act(async () => void window.dispatchEvent(new StorageEvent("storage", { key: "tp-table-settings", newValue: localStorage.getItem("tp-table-settings") })));
    await wait(10_000);
    expect(settings()).toMatchObject({ autoTopUp: true });
    expect(send).not.toHaveBeenCalled();
    expect(query("top-up-panel")).not.toBeNull();
  });
});

describe("while the hand that emptied my seat is still on the felt", () => {
  const playing = (): PublicTableState =>
    tableState({ seats: [...seats, carol], hand: { handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: null } });
  const result = { handId: "9", voided: false, board: [], rake: "0", uncalled: "0", seats: [{ seat: 2, bot: false, username: "carol", folded: false, hole: null, committed: "0", payout: "0" }] };

  it("keeps the automatic buy-in back too", async () => {
    autoOn();
    await show(playing());
    await next(held(), { result });
    expect(send).not.toHaveBeenCalled();
    await wait(10_000);
    expect(sent("buyIn")).toHaveLength(1);
  });

  it("keeps the popup back, then keeps it up through later hands", async () => {
    await show(playing());
    await next(held(), { result });
    for (const id of ["top-up-panel", "top-up-open"]) expect(query(id)).toBeNull();
    await wait(10_000);
    expect(query("top-up-panel")).not.toBeNull();
    await next(held({ hand: { ...playing().hand!, handId: "10" } }), { result });
    await next(held(), { result: { ...result, handId: "10" } });
    expect(query("top-up-panel")).not.toBeNull();
  });
});

describe("one buy-in sheet at a time", () => {
  it("replaces an open sit sheet with the popup when my hold surfaces", async () => {
    await show(tableState());
    await press("sit-here-2");
    expect(query("sit-panel")).not.toBeNull();
    await next(held());
    expect(query("top-up-panel")).not.toBeNull();
    expect(query("sit-panel")).toBeNull();
    expect(document.querySelectorAll("#sit-amount")).toHaveLength(1);
    // It was closed, not only hidden: it does not come back under a dismissed popup.
    fireEvent.click(screen.getByTestId("sit-backdrop"));
    await wait();
    expect(query("sit-panel")).toBeNull();
  });
});

describe("a seat held for another player", () => {
  it("shows the player still at the table, not as leaving, and the seat cannot be picked", async () => {
    await show(held({ holds: [{ ...hold, username: "dan" }] }));
    expect(text("seat-2-held")).toContain("dan");
    expect(text("seat-2-held")).not.toMatch(/Leaving|Held/);
    expect(screen.getByTestId("seat-2-stack").getAttribute("data-wei")).toBe("0");
    expect(screen.queryByTestId("sit-here-2")).toBeNull();
  });

  it("still says Held for a seat claimed from a bot", async () => {
    await show(held({ holds: [{ ...hold, username: "dan", claim: true }] }));
    expect(text("seat-2-held")).toContain("Held");
    expect(screen.queryByTestId("sit-here-2")).toBeNull();
  });
});
