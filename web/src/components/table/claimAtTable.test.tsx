// A player who goes straight to a table can get the free chips there, add them and find a seat, without the lobby.
import type { FaucetView } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, api: vi.fn(), deposit: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("../../lib/api", () => ({ apiRequest: mocks.api, ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => socket }));
vi.mock("../../lib/table/useTxList", () => ({ useTxList: () => ({ txs: [], run: mocks.deposit, runOutcome: vi.fn() }) }));
import { TablePage } from "./TablePage";

const TEL = 10n ** 18n;
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const CLAIM = { amountWei: (500n * TEL).toString(), txHash: `0x${"ab".repeat(32)}`, claimedAt: "2026-12-23T00:00:00.000Z" };
const provider = { request: async () => null };
const refresh = vi.fn(async () => undefined);
const socket: TableSocket = { connected: true, attempts: 0, authed: false, state: tableState(), hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: vi.fn(() => true), reconnect: vi.fn() };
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

  it("after the chips are added on a phone, shows the seats and says what to do", async () => {
    await show(390, { wallet: 500n * TEL, decision: "ready" });
    fireEvent.click(screen.getByTestId("toggle-drawer"));
    fireEvent.click(screen.getByTestId("add-tel-button"));
    await settle();
    expect(mocks.deposit).toHaveBeenCalledOnce();
    expect(screen.getByTestId("table-drawer").dataset.open).not.toBe("true");
    expect(screen.getByTestId("table-notice").textContent).toContain("Pick an empty seat to sit.");
  });

  it("a player who has claimed and is short hears how much is missing and where else to play", async () => {
    faucet = { enabled: true, amountWei: CLAIM.amountWei, available: true, claim: CLAIM };
    await show(1280, { lobby: 10n * TEL });
    expect(claimIn("cashier-claim")).toBeNull();
    const line = screen.getByTestId("cashier-missing");
    expect(line.textContent).toContain("You need 30.00 TEL more for this table.");
    expect(within(line).getByRole("link", { name: "See the other tables" }).getAttribute("href")).toBe("/");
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
