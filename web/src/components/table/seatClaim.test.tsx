// Taking a house bot's seat at a full table (PLAN 3.12 "Taking a bot's seat").
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown, signBuyIn: null as null | (() => Promise<object>) }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: async () => ({ data: CONFIG, meta: undefined }), ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));
// Real signing, unless a test holds the buy-in's signature back to see the page while it is on its way.
vi.mock("../../lib/table/signing", async (load) => {
  const real = await load<typeof import("../../lib/table/signing")>();
  return { ...real, signBuyIn: (...args: Parameters<typeof real.signBuyIn>) => (mocks.signBuyIn === null ? real.signBuyIn(...args) : mocks.signBuyIn()) };
});

import { newClaimId } from "../../lib/table/seatClaim";
import { TablePage } from "./TablePage";
import { useSeatClaim } from "./useSeatClaim";
import { setDisplayChain } from "../../lib/unit";

// The amounts here are asserted in TEL: name a chain that shows TEL, or the page takes chips from the config.
setDisplayChain(731);

const TEL = 10n ** 18n;
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const STORE = `tp-seat-claim:1:${ADDRESS}`;
const CLAIM_ID = "claim-1";
/** What the page keeps for a claim it sent. */
const kept = (wei: bigint, claimId = CLAIM_ID): string => JSON.stringify({ amountWei: wei.toString(), claimId });
const mine = { seat: 2, username: "carol", claimId: CLAIM_ID };
const myHold = (seat: number, claimId: string | undefined = CLAIM_ID) => ({ seat, username: "carol", untilMs: Date.now() + 60_000, claim: true as const, ...(claimId === undefined ? {} : { claimId }) });
const noop = async (): Promise<void> => undefined;
const carol: WalletSession = {
  provider: { request: async () => null },
  me: { address: ADDRESS, profile: { username: "carol", country: "NL", memberSince: "2026-01-01" } as never },
  meLoaded: true, account: ADDRESS, chainOk: true, wallet: 500n * TEL, lobby: 500n * TEL, decision: "ready",
  sessionKey: ("0x" + "11".repeat(32)) as `0x${string}`, chain: null, error: null, networkName: "Telcoin Adiri Testnet",
  wallets: [], chooseWallet: () => undefined, signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};

const player = tableState().seats[0]!;
const bot = { ...player, seat: 2, username: "botty", bot: true, inHand: false };
/** Three seats, all taken, one by a house bot, on a table service that takes claims. */
const full = (over: Partial<PublicTableState> = {}): PublicTableState => tableState({ houseBots: 1, seats: [...tableState().seats, bot], claims: [], holds: [], ...over });
const freed = (over: Partial<PublicTableState> = {}): PublicTableState => tableState({ houseBots: 1, claims: [], holds: [myHold(2)], ...over });

let send: Mock<(message: object) => boolean>;
function serve(state: PublicTableState, extra: Partial<TableSocket> = {}): void {
  mocks.socket = { connected: true, attempts: 0, authed: true, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send, reconnect: vi.fn(), ...extra } satisfies TableSocket;
}
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(60)));
};
async function show() {
  const view = render(<TablePage tableId={1} />);
  await settle();
  return {
    ...view,
    async next(state: PublicTableState, extra: Partial<TableSocket> = {}): Promise<void> {
      serve(state, extra);
      view.rerender(<TablePage tableId={1} />);
      await settle();
    },
  };
}
const sent = (type: string): unknown[] => send.mock.calls.map((c) => c[0] as { type: string }).filter((m) => m.type === type);
const click = async (testId: string): Promise<void> => {
  fireEvent.click(screen.getByTestId(testId));
  await settle();
};
const take = () => screen.queryByTestId("take-seat-button");
/** Every socket message brings a new holds array with new objects. */
const again = (state: PublicTableState): PublicTableState => ({ ...state, holds: state.holds!.map((h) => ({ ...h })) });
const refusal = { notice: "The buy-in was refused.", noticeCode: "REJECTED" as const, noticeSeq: 1 };
const status = () => screen.queryByTestId("seat-claim-status")?.textContent ?? null;
/** carol sits in seat 2 of the page (seat number 1). */
const carolSeated = () => [tableState().seats[0]!, { ...tableState().seats[1]!, username: "carol" }, bot];

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  mocks.signBuyIn = null;
  send = vi.fn((_: object) => true);
  mocks.session = carol;
  serve(full());
  vi.stubGlobal("innerWidth", 1408);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Take this seat", () => {
  it("stands on the bot's plate at a full table", async () => {
    await show();
    expect(screen.getByTestId("seat-2-plate").contains(take())).toBe(true);
    expect(take()!.textContent).toBe("Take this seat");
    for (const name of ["tp-btn", "small", "sit"]) expect(take()!.classList.contains(name)).toBe(true);
  });

  it.each([
    ["the table service sends no claims", full({ claims: undefined })],
    ["a seat is free", full({ seats: [tableState().seats[0]!, bot] })],
    ["no bot sits there", full({ seats: [...tableState().seats, { ...bot, bot: false }] })],
    ["someone already claimed the bot", full({ claims: [{ seat: 2, username: "dan" }] })],
  ])("is not offered when %s", async (_, state) => {
    serve(state);
    await show();
    expect(screen.getByTestId("seat-0").textContent).toContain("alice");
    expect(take()).toBeNull();
  });

  it("counts a seat held for another player as taken", async () => {
    serve(full({ seats: [tableState().seats[0]!, bot], holds: [{ seat: 1, username: "dan", untilMs: Date.now() + 60_000 }] }));
    await show();
    expect(take()).not.toBeNull();
  });

  it.each([
    ["not signed in", { ...carol, me: null, decision: null }],
    ["seated", { ...carol, me: { address: ADDRESS, profile: { ...carol.me!.profile!, username: "alice" } } }],
    ["without a usable session key", { ...carol, decision: "expired" as const }],
  ])("is not offered to a viewer who is %s", async (_, session) => {
    mocks.session = session;
    await show();
    expect(screen.getByTestId("seat-2").textContent).toContain("botty");
    expect(take()).toBeNull();
  });

  it("opens the sit panel, and confirming sends claimSeat and no buy-in, and keeps the amount", async () => {
    await show();
    await click("take-seat-button");
    fireEvent.change(screen.getByTestId("sit-amount"), { target: { value: "50" } });
    await click("sit-confirm");
    expect(sent("claimSeat")).toEqual([{ type: "claimSeat", table: 1, seat: 2, claimId: expect.stringMatching(/^[A-Za-z0-9-]{1,64}$/) }]);
    expect(sent("buyIn")).toEqual([]);
    expect(sessionStorage.getItem(STORE)).toBe(kept(50n * TEL, (sent("claimSeat")[0] as { claimId: string }).claimId));
    expect(screen.queryByTestId("sit-panel")).toBeNull();
  });
});

describe("waiting for the hand to end", () => {
  const waiting = () => full({ claims: [mine] });

  it("says which seat is coming, for as long as the state lists the claim, and offers no second claim", async () => {
    serve(waiting());
    await show();
    expect(screen.getByTestId("seat-claim-status").textContent).toBe("Seat 3 is yours after this hand.");
    await act(async () => void (await vi.advanceTimersByTimeAsync(120_000)));
    expect(screen.getByTestId("seat-claim-status")).toBeTruthy();
    expect(take()).toBeNull();
  });

  it("Cancel sends releaseSeat and forgets the amount", async () => {
    sessionStorage.setItem(STORE, kept(TEL));
    serve(waiting());
    await show();
    await click("seat-claim-cancel");
    expect(sent("releaseSeat")).toEqual([{ type: "releaseSeat", table: 1 }]);
    expect(sessionStorage.getItem(STORE)).toBeNull();
  });

  it("forgets the amount once the claim is gone without a hold", async () => {
    sessionStorage.setItem(STORE, kept(TEL));
    serve(waiting());
    const view = await show();
    await view.next(full());
    expect(screen.queryByTestId("seat-claim-status")).toBeNull();
    expect(sessionStorage.getItem(STORE)).toBeNull();
  });
});

describe("the seat is held for me", () => {
  beforeEach(() => sessionStorage.setItem(STORE, kept(50n * TEL)));

  it("buys in once with the remembered amount and shows Sitting", async () => {
    const hold = freed();
    serve(hold);
    const view = await show();
    await view.next(again(hold), { notice: null });
    await view.next({ ...again(hold), handsPlayed: 1 });
    expect(sent("buyIn")).toEqual([expect.objectContaining({ type: "buyIn", table: 1, seat: 2, amount: (50n * TEL).toString() })]);
    expect(screen.getByTestId("seat-2-sitting").textContent).toContain("Sitting");
    // A second answer to the same hold would find the amount spent and open the panel.
    expect(screen.queryByTestId("sit-panel")).toBeNull();
  });

  it("buys in once on a device whose clock is 90 s past the hold's time", async () => {
    const hold = freed({ holds: [{ ...myHold(2), untilMs: Date.now() - 90_000 }] });
    serve(hold);
    const view = await show();
    await view.next(again(hold));
    expect(sent("buyIn")).toEqual([expect.objectContaining({ seat: 2, amount: (50n * TEL).toString() })]);
  });

  it("sends nothing for a hold that arrives while my buy-in is already pending", async () => {
    serve(freed({ pending: [{ kind: "buyIn", seat: 2, username: "carol" } as never] }));
    await show();
    expect(sent("buyIn")).toEqual([]);
    expect(screen.queryByTestId("sit-panel")).toBeNull();
    expect(screen.queryByTestId("seat-claim-status")).toBeNull();
  });

  it("buys into the seat the hold names when another seat came free than the one claimed", async () => {
    serve(full({ claims: [mine] }));
    const view = await show();
    await view.next(full({ seats: [tableState().seats[0]!, bot], holds: [myHold(1)] }));
    expect(sent("buyIn")).toEqual([expect.objectContaining({ seat: 1, amount: (50n * TEL).toString() })]);
  });

  it("names the held seat, not the claimed one, when it asks for the amount", async () => {
    sessionStorage.clear();
    serve(full({ claims: [{ seat: 2, username: "carol" }] }));
    const view = await show();
    await view.next(full({ seats: [tableState().seats[0]!, bot], holds: [{ seat: 1, username: "carol", untilMs: Date.now() + 60_000, claim: true }] }));
    expect(screen.getByTestId("seat-claim-status").textContent).toBe("Seat 2 is held for you.");
    expect(screen.getByTestId("sit-panel").getAttribute("aria-label")).toBe("Sit at seat 2");
  });

  it("does not send it again after a refusal", async () => {
    const hold = freed();
    serve(hold);
    const view = await show();
    await view.next(again(hold), { notice: "The buy-in was refused.", noticeCode: "REJECTED", noticeSeq: 1 });
    expect(sent("buyIn")).toHaveLength(1);
    expect(screen.queryByTestId("sit-panel")).toBeNull();
  });

  it("forgets the amount once I am seated", async () => {
    serve(freed());
    const view = await show();
    await view.next(full({ seats: [...tableState().seats, { ...bot, username: "carol", bot: false }] }));
    expect(sessionStorage.getItem(STORE)).toBeNull();
  });

  it.each([
    ["no amount is remembered", () => sessionStorage.clear(), carol],
    ["the lobby balance no longer covers it", () => undefined, { ...carol, lobby: 45n * TEL }],
  ])("says so and opens the sit panel when %s", async (_, arrange, session) => {
    arrange();
    mocks.session = session;
    serve(freed());
    await show();
    expect(sent("buyIn")).toEqual([]);
    expect(screen.getByTestId("seat-claim-status").textContent).toBe("Seat 3 is held for you.");
    expect(screen.getByTestId("sit-panel").getAttribute("aria-label")).toBe("Sit at seat 3");
  });

  it("is not read as out of chips", async () => {
    serve(freed());
    await show();
    expect(screen.queryByTestId("top-up-panel")).toBeNull();
    expect(screen.queryByTestId("top-up-open")).toBeNull();
    expect(screen.queryByTestId("top-up-status")).toBeNull();
    expect(sent("releaseSeat")).toEqual([]);
  });
});

describe("a remembered amount is spent once", () => {
  beforeEach(() => sessionStorage.setItem(STORE, kept(50n * TEL)));

  // A claim whose end this page never saw: the amount must not pay for a later claim.
  it("forgets an amount when the table shows neither my claim nor my hold for a while", async () => {
    const view = await show();
    await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
    expect(sessionStorage.getItem(STORE)).toBeNull();
    await view.next(freed());
    expect(sent("buyIn")).toEqual([]);
    expect(status()).toBe("Seat 3 is held for you.");
  });

  // After a reload the amount must last until the table and the profile have both arrived.
  it.each([
    ["table state", carol, null],
    ["profile", { ...carol, me: { address: ADDRESS, profile: null } } as never, freed()],
  ])("keeps the amount while the %s is still missing, and buys in with it", async (_, session, state) => {
    mocks.session = session;
    serve(state as PublicTableState);
    const view = await show();
    mocks.session = carol;
    await view.next(freed());
    expect(sent("buyIn")).toEqual([expect.objectContaining({ seat: 2, amount: (50n * TEL).toString() })]);
  });

  it("forgets the amount before the automatic buy-in, so a reload does not send it again", async () => {
    const atSend: (string | null)[] = [];
    send.mockImplementation((message) => {
      if ((message as { type: string }).type === "buyIn") atSend.push(sessionStorage.getItem(STORE));
      return true;
    });
    const hold = freed();
    serve(hold);
    const view = await show();
    await view.next(again(hold), refusal);
    view.unmount();
    serve(again(hold));
    await show();
    expect(atSend).toEqual([null]);
    expect(sent("buyIn")).toHaveLength(1);
    expect(status()).toBe("Seat 3 is held for you.");
  });
});

describe("a held seat that was not bought into", () => {
  beforeEach(() => sessionStorage.setItem(STORE, kept(50n * TEL)));

  it("keeps its line, Cancel and Sit here after a refused automatic buy-in", async () => {
    const hold = freed();
    serve(hold);
    const view = await show();
    expect(status()).toBeNull();
    await view.next(again(hold), refusal);
    expect(status()).toBe("Seat 3 is held for you.");
    expect(screen.getByTestId("seat-claim-cancel")).toBeTruthy();
    await click("sit-here-2");
    expect(screen.getByTestId("sit-panel").getAttribute("aria-label")).toBe("Sit at seat 3");
  });

  it.each([
    ["not yet proven", carol, { authed: false }],
    ["expired", { ...carol, decision: "expired" as const }, {}],
  ])("has its line and Cancel while the session key is %s", async (_, session, extra) => {
    mocks.session = session;
    serve(freed(), extra);
    await show();
    expect(sent("buyIn")).toEqual([]);
    expect(status()).toBe("Seat 3 is held for you.");
    expect(screen.getByTestId("seat-claim-cancel")).toBeTruthy();
  });
});

describe("a viewer who sits somewhere", () => {
  it.each([
    ["a claim", () => full({ seats: carolSeated(), claims: [{ seat: 2, username: "carol" }] })],
    ["a hold", () => freed({ seats: carolSeated() })],
  ])("is not told about %s", async (_, state) => {
    serve(state());
    await show();
    expect(screen.getByTestId("seat-1").textContent).toContain("carol");
    expect(status()).toBeNull();
  });
});

const LEAVES = "The bot leaves when this hand ends, and you join the next one.";

describe("the sit panel on a bot's seat", () => {
  it("says that it takes the seat, not that it sits at once", async () => {
    await show();
    await click("take-seat-button");
    expect(screen.getByTestId("sit-panel").getAttribute("aria-label")).toBe("Take seat 3");
    expect(screen.getByTestId("sit-confirm").textContent).toBe("Take this seat");
    expect(screen.getByTestId("sit-panel").textContent).toContain(LEAVES);
  });

  it("keeps the sit wording for a held seat", async () => {
    serve(freed());
    await show();
    expect(screen.getByTestId("sit-panel").getAttribute("aria-label")).toBe("Sit at seat 3");
    expect(screen.getByTestId("sit-confirm").textContent).toBe("Sit here");
    expect(screen.getByTestId("sit-panel").textContent).not.toContain(LEAVES);
  });
});

describe("the hint in the action area", () => {
  it("points at a bot's seat when only bots' seats are on offer", async () => {
    const view = await show();
    expect(screen.getByTestId("action-band").textContent).toContain("Pick a bot's seat to take.");
    expect(screen.getByTestId("action-band").textContent).not.toContain("Pick an empty seat");
    await view.next(full({ claims: undefined }));
    expect(screen.getByTestId("action-band").textContent).toContain("Pick an empty seat.");
    expect(screen.getByTestId("action-band").textContent).not.toContain("Pick a bot's seat");
  });
});

describe("a way out and a refusal", () => {
  it("Cancel on a held seat sends releaseSeat", async () => {
    serve(freed());
    await show();
    await click("seat-claim-cancel");
    expect(sent("releaseSeat")).toEqual([{ type: "releaseSeat", table: 1 }]);
  });

  const refused = { notice: "Add chips to your lobby balance first.", noticeCode: "REJECTED" as const, noticeSeq: 1 };

  it("forgets the amount of a claim that was refused", async () => {
    const view = await show();
    await click("take-seat-button");
    await click("sit-confirm");
    expect(sessionStorage.getItem(STORE)).not.toBeNull();
    await view.next(full(), refused);
    expect(sessionStorage.getItem(STORE)).toBeNull();
  });

  it("keeps the amount when an error arrives after the claim was listed", async () => {
    const view = await show();
    await click("take-seat-button");
    await click("sit-confirm");
    const claims = [{ ...mine, claimId: (sent("claimSeat")[0] as { claimId: string }).claimId }];
    await view.next(full({ claims }));
    await view.next(full({ claims }), refused);
    expect(sessionStorage.getItem(STORE)).not.toBeNull();
  });
});

describe("a full table with a bot seat to take", () => {
  it("still offers Pick a seat in the cashier, and not without claims", async () => {
    const view = await show();
    expect(screen.getByTestId("pick-seat-button")).toBeTruthy();
    await view.next(full({ claims: undefined }));
    expect(screen.queryByTestId("pick-seat-button")).toBeNull();
  });
});

/** Confirms a claim of the bot's seat for 50 and returns the id the page gave it. */
async function takeSeat(): Promise<string> {
  await click("take-seat-button");
  fireEvent.change(screen.getByTestId("sit-amount"), { target: { value: "50" } });
  await click("sit-confirm");
  return (sent("claimSeat").at(-1) as { claimId: string }).claimId;
}
const pass = async (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("a remembered amount belongs to one claim", () => {
  // Another tab cancelled this tab's claim and made its own; this tab still has the older amount.
  it("does not spend an amount on the hold of another claim, and forgets it", async () => {
    sessionStorage.setItem(STORE, kept(80n * TEL, "older"));
    serve(freed());
    await show();
    expect(sent("buyIn")).toEqual([]);
    expect(sessionStorage.getItem(STORE)).toBeNull();
    expect(status()).toBe("Seat 3 is held for you.");
    expect(screen.getByTestId("seat-claim-cancel")).toBeTruthy();
  });

  it("forgets the amount when the listed claim of mine is another one, and keeps the waiting line", async () => {
    sessionStorage.setItem(STORE, kept(80n * TEL, "older"));
    serve(full({ claims: [mine] }));
    await show();
    expect(sessionStorage.getItem(STORE)).toBeNull();
    expect(status()).toBe("Seat 3 is yours after this hand.");
  });

  it("does not buy into a hold that names no claim", async () => {
    sessionStorage.setItem(STORE, kept(50n * TEL));
    serve(freed({ holds: [myHold(2, "")].map(({ claimId: _, ...hold }) => hold) }));
    await show();
    expect(sent("buyIn")).toEqual([]);
    expect(sessionStorage.getItem(STORE)).toBeNull();
    expect(status()).toBe("Seat 3 is held for you.");
  });

  it.each([
    ["a hold", () => freed()],
    ["a listed claim", () => full({ claims: [mine] })],
  ])("forgets an amount stored in the old shape, seen with %s", async (_, state) => {
    sessionStorage.setItem(STORE, (50n * TEL).toString());
    serve(state());
    await show();
    expect(sent("buyIn")).toEqual([]);
    expect(sessionStorage.getItem(STORE)).toBeNull();
  });

  it("buys in once after a reload during the hand", async () => {
    const first = await show();
    const claimId = await takeSeat();
    await first.next(full({ claims: [{ ...mine, claimId }] }));
    first.unmount();
    const view = await show();
    await pass(60_000);
    const hold = freed({ holds: [myHold(2, claimId)] });
    await view.next(hold);
    await view.next(again(hold));
    expect(sent("buyIn")).toEqual([expect.objectContaining({ seat: 2, amount: (50n * TEL).toString() })]);
  });

  it("keeps the amount over a reload that comes before the claim is listed, and buys in once", async () => {
    const first = await show();
    const claimId = await takeSeat();
    first.unmount();
    serve(full());
    const view = await show();
    expect(sessionStorage.getItem(STORE)).toBe(kept(50n * TEL, claimId));
    await view.next(full({ claims: [{ ...mine, claimId }] }));
    await pass(60_000);
    const hold = freed({ holds: [myHold(2, claimId)] });
    await view.next(hold);
    await view.next(again(hold));
    expect(sent("buyIn")).toEqual([expect.objectContaining({ seat: 2, amount: (50n * TEL).toString() })]);
  });

  it("forgets the amount of a claim sent from here that the table never lists", async () => {
    await show();
    await takeSeat();
    expect(sessionStorage.getItem(STORE)).not.toBeNull();
    await pass(30_000);
    expect(sessionStorage.getItem(STORE)).toBeNull();
  });

  it("shows nothing new for a table service without claims", async () => {
    sessionStorage.setItem(STORE, kept(50n * TEL));
    serve(full({ claims: undefined, holds: undefined }));
    await show();
    expect(status()).toBeNull();
    expect(take()).toBeNull();
    expect(sent("buyIn")).toEqual([]);
  });

  it.each([
    ["with randomUUID", globalThis.crypto],
    ["without it, as on a page served over plain http", {}],
  ])("makes ids the table accepts, a new one each time, %s", (_, crypto) => {
    vi.stubGlobal("crypto", crypto);
    const made = [newClaimId(), newClaimId()];
    for (const id of made) expect(id).toMatch(/^[A-Za-z0-9-]{1,64}$/);
    expect(made[0]).not.toBe(made[1]);
  });
});

describe("while the automatic buy-in is on its way", () => {
  beforeEach(() => sessionStorage.setItem(STORE, kept(50n * TEL)));

  it("does not say the seat is held, and then shows Sitting", async () => {
    let sign = (): void => undefined;
    mocks.signBuyIn = () => new Promise((resolve) => (sign = () => resolve({ type: "buyIn", table: 1, seat: 2 })));
    serve(freed());
    await show();
    expect(status()).toBeNull();
    expect(screen.queryByTestId("sit-panel")).toBeNull();
    sign();
    await settle();
    expect(sent("buyIn")).toHaveLength(1);
    expect(status()).toBeNull();
    expect(screen.getByTestId("seat-2-sitting").textContent).toContain("Sitting");
  });

  it("says it again when the buy-in could not be signed", async () => {
    let fail = (): void => undefined;
    mocks.signBuyIn = () => new Promise((_, reject) => (fail = () => reject(new Error("no key"))));
    serve(freed());
    await show();
    expect(status()).toBeNull();
    fail();
    await settle();
    expect(sent("buyIn")).toEqual([]);
    expect(status()).toBe("Seat 3 is held for you.");
  });

  it("says it again when the buy-in is still not sent after the sit expiry", async () => {
    mocks.signBuyIn = () => new Promise(() => undefined);
    serve(freed());
    await show();
    await pass(28_000);
    expect(status()).toBeNull();
    await pass(3_000);
    expect(status()).toBe("Seat 3 is held for you.");
    expect(screen.getByTestId("seat-claim-cancel")).toBeTruthy();
  });

  it("says it again when the buy-in's promise rejects", async () => {
    let fail = (): void => undefined;
    const buyIn = vi.fn(() => new Promise<void>((_, reject) => (fail = () => reject(new Error("lost")))));
    const state = freed();
    const { result } = renderHook(() => useSeatClaim({ tableId: 1, state, username: "carol", account: ADDRESS, ready: true, lobby: 500n * TEL, noticeSeq: 0, serverError: false, buyIn, askAmount: vi.fn() }));
    expect(buyIn).toHaveBeenCalledTimes(1);
    expect(result.current.heldSeat).toBeNull();
    fail();
    await settle();
    expect(result.current.heldSeat).toBe(2);
  });
});
