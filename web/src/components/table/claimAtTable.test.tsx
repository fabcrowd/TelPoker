// A player who goes straight to a table can get the free chips there, add them and find a seat, without the lobby.
import { ADIRI_FAUCET_URL, type FaucetView } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, api: vi.fn(), deposit: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("../../lib/api", () => ({ apiRequest: mocks.api, ApiError: class extends Error { constructor(readonly code: string, message = code) { super(message); } } }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => socket }));
vi.mock("../../lib/table/useTxList", () => ({ useTxList: () => ({ txs: [], run: mocks.deposit, runOutcome: vi.fn() }) }));
import { ApiError } from "../../lib/api";
import { TablePage } from "./TablePage";
import { setDisplayChain } from "../../lib/unit";

// The amounts here are asserted in TEL: name a chain that shows TEL, or the page takes chips from the config.
setDisplayChain(731);

const TEL = 10n ** 18n;
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const CLAIM = { amountWei: (500n * TEL).toString(), txHash: `0x${"ab".repeat(32)}`, claimedAt: "2026-12-23T00:00:00.000Z" };
const provider = { request: async () => null };
const refresh = vi.fn(async () => undefined);
const socket: TableSocket = { connected: true, attempts: 0, authed: false, proving: false, state: tableState(), hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: vi.fn(() => true), reconnect: vi.fn() };
const newcomer = (over: Partial<WalletSession> = {}): WalletSession => ({
  provider, me: { address: ADDRESS, profile: { username: "carol", country: "NL", memberSince: "2026-01-01" } as never }, meLoaded: true, account: ADDRESS,
  chainOk: true, wallet: 0n, lobby: 0n, decision: "first-time", sessionKey: null, chain: { provider, reader: provider, config: CONFIG, owner: ADDRESS } as never, error: null,
  networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined, signIn: async () => undefined, ensureChain: async () => true, switchChain: async () => undefined, refresh, ...over,
});

let faucet: unknown;
const settle = (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(10)));
async function show(width: number, over: Partial<WalletSession> = {}): Promise<() => Promise<void>> {
  vi.stubGlobal("innerWidth", width);
  mocks.session = newcomer(over);
  const { rerender } = render(<TablePage tableId={1} />);
  await settle();
  return async () => {
    rerender(<TablePage tableId={1} />);
    await settle();
  };
}
const claimIn = (id: string) => within(screen.getByTestId(id)).queryByRole("button", { name: /^Claim / });
const amount = (): string => (screen.getByTestId("add-tel-amount") as HTMLInputElement).value;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  faucet = { enabled: true, amountWei: CLAIM.amountWei, available: true, claim: null } satisfies FaucetView;
  mocks.api.mockImplementation(async (path: string) => ({ data: path === "/api/faucet" ? faucet : path === "/api/faucet/claim" ? CLAIM : { ...CONFIG, chainId: 2017 } }));
  mocks.deposit.mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the free claim at a table", () => {
  it("on a phone: the prompt claims first, and only then leads to the cashier", async () => {
    const again = await show(390);
    expect(screen.queryByTestId("prompt-open-cashier")).toBeNull();
    fireEvent.click(claimIn("prompt-claim")!);
    await settle();
    expect(refresh).toHaveBeenCalled();
    mocks.session = newcomer({ wallet: 500n * TEL });
    await again();
    expect(screen.getByTestId("prompt-claim").textContent).toContain("Sent 500.00 TEL");
    expect(claimIn("prompt-claim")).toBeNull();
    fireEvent.click(screen.getByTestId("prompt-open-cashier"));
    await settle();
    expect(screen.getByTestId("table-drawer").dataset.open).toBe("true");
    expect(amount()).toBe("400");
  });

  it("on a desktop: the open cashier starts with the claim and suggests nothing the wallet cannot send", async () => {
    await show(1280);
    expect(claimIn("cashier-claim")).not.toBeNull();
    expect(amount()).toBe("");
    fireEvent.change(screen.getByTestId("add-tel-amount"), { target: { value: "3" } });
    fireEvent.click(screen.getByTestId("add-tel-button"));
    expect(screen.getByTestId("cashier-error").textContent).toContain("Get your free TEL above");
    expect(mocks.deposit).not.toHaveBeenCalled();
  });

  it("a player who has used the claim still finds the public faucet in the cashier", async () => {
    faucet = { enabled: true, amountWei: CLAIM.amountWei, available: true, claim: CLAIM };
    await show(1280, { lobby: 100n * TEL });
    const faucetButton = within(screen.getByTestId("table-drawer")).getByTestId("adiri-faucet-button");
    expect(faucetButton.getAttribute("href")).toBe(ADIRI_FAUCET_URL);
    expect(faucetButton.className).toContain("tp-btn");
    expect(faucetButton.textContent).toBe("Adiri faucet");
  });

  it("on a phone, the bar that stays after the prompt is dismissed leads to the claim first, and to the deposit once there are chips", async () => {
    const again = await show(390);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.getByTestId("first-deposit-button").textContent).toBe("Get TEL");
    fireEvent.click(screen.getByTestId("first-deposit-button"));
    await settle();
    expect(screen.getByTestId("table-drawer").dataset.open).toBe("true");
    expect(claimIn("cashier-claim")).not.toBeNull();
    mocks.session = newcomer({ wallet: 500n * TEL });
    await again();
    expect(screen.getByTestId("first-deposit-button").textContent).toBe("Add TEL");
  });

  it.each([
    ["this network has used up its claims of the day", { enabled: true, amountWei: CLAIM.amountWei, available: false, networkLimited: true, claim: null }],
    ["the claim is used", { enabled: true, amountWei: CLAIM.amountWei, available: true, claim: CLAIM }],
  ])("an empty wallet is not told to add chips when %s", async (_, answer) => {
    faucet = answer;
    await show(390);
    expect(screen.queryByTestId("prompt-open-cashier")).toBeNull();
    expect(screen.getByTestId("prompt-missing").textContent).toContain("You need 40.00 TEL more for this table.");
    expect(screen.queryByTestId("first-deposit-steps")).toBeNull();
    const bar = screen.getByTestId("first-deposit-bar").textContent;
    expect(bar).toContain("You need 40.00 TEL more to take a seat.");
    expect(bar).not.toContain("Add TEL");
  });

  it("on a phone, Pick a seat closes the cashier; at a full table there is no such button", async () => {
    const again = await show(390, { lobby: 100n * TEL, decision: "ready" });
    fireEvent.click(screen.getByTestId("toggle-drawer"));
    await settle();
    expect(screen.getByTestId("table-drawer").dataset.open).toBe("true");
    fireEvent.click(screen.getByTestId("pick-seat-button"));
    await settle();
    expect(screen.getByTestId("table-drawer").dataset.open).not.toBe("true");
    const { state } = socket;
    socket.state = { ...state!, rules: { ...state!.rules, maxSeats: state!.seats.length } };
    await again();
    expect(screen.queryByTestId("pick-seat-button")).toBeNull();
    socket.state = state;
  });

  it("after a top-up with an ended session key, the renewal stands beside the confirmation", async () => {
    await show(1280, { lobby: 100n * TEL, wallet: 500n * TEL, decision: "missing" });
    expect(screen.queryByTestId("cashier-renew-next")).toBeNull();
    fireEvent.click(screen.getByTestId("add-tel-button"));
    await settle();
    expect(screen.getByTestId("add-confirmed")).toBeTruthy();
    expect(within(screen.getByTestId("cashier-renew-next")).getByTestId("renew-session-key")).toBeTruthy();
    expect(screen.getAllByTestId("renew-session-key")).toHaveLength(1);
  });

  it("an ended session key with an empty wallet: the prompt offers the claim beside the renewal, and only the renewal once there are chips", async () => {
    const again = await show(390, { decision: "missing", lobby: 100n * TEL });
    expect(claimIn("prompt-claim")).not.toBeNull();
    expect(screen.getByTestId("prompt-renew-fee")).toBeTruthy();
    expect(screen.getByTestId("prompt-renew-key")).toBeTruthy();
    mocks.session = newcomer({ decision: "missing", lobby: 100n * TEL, wallet: 500n * TEL });
    await again();
    expect(screen.queryByTestId("prompt-claim")).toBeNull();
    expect(screen.queryByTestId("prompt-renew-fee")).toBeNull();
  });

  it("an ended key and an empty wallet whose claim is used: the prompt links to the public faucet and keeps the renewal", async () => {
    faucet = { enabled: true, amountWei: CLAIM.amountWei, available: true, claim: CLAIM };
    await show(390, { decision: "missing", lobby: 100n * TEL });
    expect(claimIn("prompt-claim")).toBeNull();
    const link = within(screen.getByTestId("prompt-claim")).getByRole("link", { name: "Telcoin's public Adiri faucet" });
    expect(link.classList.contains("btn")).toBe(false);
    expect(screen.getByTestId("prompt-renew-key")).toBeTruthy();
  });

  it("an ended key: once the claim is sent, the prompt no longer calls the wallet empty while the balance catches up", async () => {
    await show(390, { decision: "missing", lobby: 100n * TEL });
    fireEvent.click(claimIn("prompt-claim")!);
    await settle();
    expect(screen.getByTestId("prompt-claim").textContent).toContain("Sent 500.00 TEL");
    expect(screen.queryByTestId("prompt-renew-fee")).toBeNull();
  });

  it("a pending claim outlives the prompt it was pressed in, and the cashier shows it too", async () => {
    let answer = (): unknown => Promise.reject(new (ApiError as unknown as new (code: string) => Error)("FAUCET_PENDING"));
    mocks.api.mockImplementation(async (path: string) => (path === "/api/faucet/claim" ? answer() : { data: path === "/api/faucet" ? faucet : { ...CONFIG, chainId: 2017 } }));
    await show(390);
    fireEvent.click(claimIn("prompt-claim")!);
    await settle();
    expect(claimIn("cashier-claim")).toBeNull();
    expect(screen.getByTestId("cashier-claim").textContent).toContain("way");
    expect(screen.queryByTestId("prompt-open-cashier")).toBeNull();
    expect(screen.queryByTestId("prompt-missing")).toBeNull();
    expect(screen.queryByTestId("cashier-missing")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByTestId("prompt-claim")).toBeNull();
    faucet = { enabled: true, amountWei: CLAIM.amountWei, available: true, claim: CLAIM };
    await act(async () => void (await vi.advanceTimersByTimeAsync(6_000)));
    expect(screen.getByTestId("cashier-claim").textContent).toContain("Sent 500.00 TEL");
  });

  it("a claim answer nobody can read takes nothing down", async () => {
    mocks.api.mockImplementation(async (path: string) => ({ data: path === "/api/faucet" ? faucet : path === "/api/faucet/claim" ? {} : { ...CONFIG, chainId: 2017 } }));
    await show(1280);
    fireEvent.click(claimIn("cashier-claim")!);
    await settle();
    expect(screen.getByTestId("cashier-claim").textContent).toContain("The claim failed.");
    expect(screen.getByTestId("withdraw-button")).toBeTruthy();
  });

  it("asks again when the first question about the claim got no answer", async () => {
    const view = faucet;
    faucet = undefined;
    await show(1280);
    expect(claimIn("cashier-claim")).toBeNull();
    faucet = view;
    await act(async () => void (await vi.advanceTimersByTimeAsync(11_000)));
    expect(claimIn("cashier-claim")).not.toBeNull();
  });

  it("a balance that arrives later does not replace what the player typed", async () => {
    const again = await show(1280);
    fireEvent.change(screen.getByTestId("add-tel-amount"), { target: { value: "77" } });
    mocks.session = newcomer({ wallet: 500n * TEL });
    await again();
    expect(amount()).toBe("77");
  });

  it("a player who has claimed and is short hears how much is missing and where else to play", async () => {
    faucet = { enabled: true, amountWei: CLAIM.amountWei, available: true, claim: CLAIM };
    await show(1280, { lobby: 10n * TEL });
    expect(claimIn("cashier-claim")).toBeNull();
    const line = screen.getByTestId("cashier-missing");
    expect(line.textContent).toContain("You need 30.00 TEL more for this table.");
    expect(within(line).getByRole("link", { name: "See the other tables" }).getAttribute("href")).toBe("/#tables");
  });

  it("a player with enough who has nothing to claim sees none of it", async () => {
    faucet = { enabled: true, amountWei: CLAIM.amountWei, available: true, claim: CLAIM };
    await show(1280, { lobby: 100n * TEL });
    expect(screen.queryByTestId("cashier-claim")).toBeNull();
    expect(screen.queryByTestId("cashier-missing")).toBeNull();
  });

  it.each([["a malformed answer", { nonsense: true }], ["no answer", undefined]])("%s never takes the cashier or the ways out down", async (_, answer) => {
    faucet = answer;
    await show(1280);
    expect(screen.getByTestId("withdraw-button")).toBeTruthy();
    expect(screen.getByTestId("exits")).toBeTruthy();
  });
});
