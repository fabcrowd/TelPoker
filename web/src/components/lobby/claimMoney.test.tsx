// A confirmed claim shows in "Your money" at once, not at the panel's next poll.
import { ADIRI_FAUCET_URL, type FaucetView, type MyAccount } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "../../lib/api";
import { lobbyTable, TEL } from "../../lib/lobby/fixtures";
import { loadBalances, loadTables } from "../../lib/lobby/load";
import { setDisplayChain } from "../../lib/unit";
import { resolveWallet, type Eip1193Provider } from "../../lib/wallet";
import { Lobby } from "./Lobby";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../../lib/api", async (original) => ({ ...(await original<object>()), apiRequest: vi.fn() }));
vi.mock("../../lib/lobby/load", () => ({ loadTables: vi.fn(), loadBalances: vi.fn() }));
vi.mock("../../lib/wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));

const ADDRESS = "0x00000000000000000000000000000000000000d4";
const ME: MyAccount = { address: ADDRESS, profile: { bot: false, username: "zoe", country: "US", memberSince: "2026-12-01T00:00:00.000Z", showOnLeaderboards: true } };
const CLAIM_WEI = TEL / 200n;
const CLAIM = { amountWei: CLAIM_WEI.toString(), txHash: `0x${"ab".repeat(32)}`, claimedAt: "2026-12-22T00:00:00.000Z" };
const OFFER: FaucetView = { enabled: true, amountWei: CLAIM_WEI.toString(), available: true, claim: null };
const provider: Eip1193Provider = { request: async ({ method }) => (method === "eth_chainId" ? "0x7e1" : [ADDRESS]) };

let balance = 0n;
let faucet: FaucetView = OFFER;
let pending = false;
const later = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const walletShown = (): string => screen.getByTestId("money-wallet").textContent ?? "";

beforeEach(() => {
  vi.useFakeTimers();
  setDisplayChain(2017);
  balance = 0n;
  faucet = OFFER;
  pending = false;
  vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
  vi.mocked(loadTables).mockResolvedValue([lobbyTable(1, 0)]);
  vi.mocked(loadBalances).mockImplementation(async () => ({ lobby: 0n, wallet: balance }));
  vi.mocked(apiRequest).mockImplementation(async (path) => {
    if (path === "/api/faucet") return { data: faucet, meta: undefined } as never;
    if (pending) throw new ApiError("FAUCET_PENDING", "pending", 409);
    balance = CLAIM_WEI;
    return { data: CLAIM, meta: undefined } as never;
  });
});
afterEach(() => {
  cleanup();
  setDisplayChain(null);
  vi.useRealTimers();
  vi.resetAllMocks();
});

/** A table this claim can pay for. */
const CHEAP = lobbyTable(1, 0, { minBuyIn: (CLAIM_WEI / 2n).toString() });
const row = (): HTMLElement | null => screen.queryByTestId("get-chips-row");

async function claim(table = lobbyTable(1, 0)): Promise<void> {
  vi.mocked(loadTables).mockResolvedValue([table]);
  render(<Lobby initialTables={[table]} me={ME} chainId={2017} />);
  await later(10);
  expect(walletShown()).toContain("0 chips");
  fireEvent.click(within(screen.getByTestId("get-chips-row")).getByRole("button", { name: "Claim 50,000 chips" }));
  await later(10);
}

describe("the money panel after a claim", () => {
  it("reads again as soon as the claim is answered", async () => {
    await claim();
    expect(walletShown()).toContain("50,000 chips");
  });

  it("reads again when a claim that was on its way is found", async () => {
    pending = true;
    await claim();
    expect(walletShown()).not.toContain("50,000");
    balance = CLAIM_WEI;
    faucet = { ...OFFER, claim: CLAIM as FaucetView["claim"] };
    // The watch's first read, well before the panel's own 15 s poll.
    await later(5_000);
    expect(walletShown()).toContain("50,000 chips");
  });
});

describe("the row after a claim", () => {
  it("stays with what was sent, its transaction and the next step, until it is closed", async () => {
    await claim(CHEAP);
    await later(20_000);
    expect(row()?.textContent).toContain("Sent 50,000 chips");
    expect(within(row()!).getByRole("link", { name: "See the transaction" }).getAttribute("href")).toContain(CLAIM.txHash);
    expect(within(row()!).getByRole("link", { name: "Pick a table" }).getAttribute("href")).toBe("/table/1");
    fireEvent.click(within(row()!).getByRole("button", { name: "Close" }));
    expect(row()).toBeNull();
    // The button took itself away: the focus goes to the lobby, not to the top of the document.
    expect(document.activeElement).toBe(document.getElementById("tables"));
  });

  it("closed after a claim too small for any table, leaves the explanation where Get chips points", async () => {
    await claim();
    await later(20_000);
    fireEvent.click(within(row()!).getByRole("button", { name: "Close" }));
    expect(row()).toBeNull();
    expect(screen.getByTestId("lobby-get-chips").getAttribute("href")).toBe("#get-started");
    const target = document.getElementById("get-started");
    expect(target).toBe(screen.getByTestId("chips-short"));
    expect(within(target!).getByRole("link", { name: "Telcoin's public Adiri faucet" })).toBeTruthy();
    expect(document.activeElement).toBe(document.getElementById("tables"));
  });

  it("stays while the claim is on its way, and when it arrives", async () => {
    pending = true;
    await claim(CHEAP);
    expect(row()).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    balance = CLAIM_WEI;
    faucet = { ...OFFER, claim: CLAIM as FaucetView["claim"] };
    await later(5_000);
    expect(within(row()!).getByRole("link", { name: "See the transaction" })).toBeTruthy();
    expect(within(row()!).getByRole("link", { name: "Pick a table" })).toBeTruthy();
  });

  it("offers no table that the claim cannot pay for, and says where else test TEL comes from", async () => {
    await claim();
    await later(20_000);
    expect(within(row()!).queryByRole("link", { name: "Pick a table" })).toBeNull();
    expect(within(row()!).getByRole("link", { name: "Telcoin's public Adiri faucet" })).toBeTruthy();
  });

  it("is one short line on a later visit of a player who has claimed and is short", async () => {
    faucet = { ...OFFER, claim: CLAIM as FaucetView["claim"] };
    render(<Lobby initialTables={[lobbyTable(1, 0)]} me={ME} chainId={2017} />);
    await later(10);
    expect(row()).toBeNull();
    expect(screen.queryByTestId("get-started")).toBeNull();
    const line = screen.getByTestId("chips-short");
    expect(line.textContent).toBe("This account has had its free chips and has too few for a table. Telcoin's public Adiri faucet, a separate site, also sends test TEL.");
    expect(within(line).getByRole("link").getAttribute("href")).toBe(ADIRI_FAUCET_URL);
  });
});
