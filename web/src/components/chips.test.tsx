// The pages on Adiri: chips on screen and in the fields, exact wei underneath, and the wallet's TEL figure where it is asked.
import type { LobbyTableView, MyAccount } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "../lib/api";
import { lobbyTable } from "../lib/lobby/fixtures";
import { loadBalances, loadTables } from "../lib/lobby/load";
import { depositCall, withdrawCall } from "../lib/table/chain";
import { CONFIG, tableState } from "../lib/table/fixtures";
import type { WalletSession } from "../lib/table/useWalletSession";
import { setDisplayChain } from "../lib/unit";
import { resolveWallet } from "../lib/wallet";
import { HowASeatWorks } from "./lobby/HowASeatWorks";
import { Lobby } from "./lobby/Lobby";
import { GetStarted } from "./onboarding/GetStarted";
import { ActionBar } from "./table/ActionBar";
import { Cashier } from "./table/Cashier";
import { SitPanel } from "./table/SitPanel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../lib/api", async (original) => ({ ...(await original<object>()), apiRequest: vi.fn() }));
vi.mock("../lib/lobby/load", () => ({ loadTables: vi.fn(), loadBalances: vi.fn() }));
vi.mock("../lib/wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));
vi.mock("../lib/table/chain", async (original) => ({ ...(await original<object>()), depositCall: vi.fn(() => ({})), withdrawCall: vi.fn(() => ({})) }));

const CHIP = 10n ** 11n;
const RATE = "10,000,000 chips = 1 test TEL";
const CLAIM_WEI = 5_000_000_000_000_000n;
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const ME: MyAccount = { address: ADDRESS, profile: { bot: false, username: "zoe", country: "US", memberSince: "2026-12-01T00:00:00.000Z", showOnLeaderboards: true } };
const chips = (n: bigint): string => (n * CHIP).toString();

const bigTable: LobbyTableView = lobbyTable(1, 0, { smallBlind: chips(5_000n), bigBlind: chips(10_000n), minBuyIn: chips(200_000n), maxBuyIn: chips(1_000_000n) });
const smallTable: LobbyTableView = lobbyTable(2, 0, { smallBlind: "5000000000000", bigBlind: "10000000000000", minBuyIn: "200000000000000", maxBuyIn: "1000000000000000" });

const settle = (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(10)));
const type = (id: string, value: string): boolean => fireEvent.change(screen.getByTestId(id), { target: { value } });

beforeEach(() => {
  vi.useFakeTimers();
  setDisplayChain(2017);
  vi.mocked(resolveWallet).mockResolvedValue({ provider: { request: async () => "0x7e1" }, wallets: [] });
  vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: 0n });
  vi.mocked(loadTables).mockResolvedValue([bigTable, smallTable]);
  vi.mocked(apiRequest).mockResolvedValue({ data: { enabled: true, amountWei: CLAIM_WEI.toString(), available: true, claim: null }, meta: undefined } as never);
});
afterEach(() => {
  cleanup();
  setDisplayChain(null);
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("the lobby in chips", () => {
  it("shows both tables' stakes and buy-ins", async () => {
    render(<Lobby initialTables={[bigTable, smallTable]} me={null} networkName="Telcoin Adiri Testnet" chainId={2017} />);
    await settle();
    const row = (id: number) => within(screen.getByTestId(`lobby-row-${id}`));
    expect(row(1).getByTestId("lobby-blinds").textContent).toBe("Blinds (chips) 5,000 / 10,000");
    expect(row(1).getByTestId("lobby-buyin").textContent).toBe("Buy-in (chips) 200,000 – 1,000,000");
    expect(row(2).getByTestId("lobby-blinds").textContent).toBe("Blinds (chips) 50 / 100");
    expect(row(2).getByTestId("lobby-buyin").textContent).toBe("Buy-in (chips) 2,000 – 10,000");
  });
});

describe.each([[2017, "chips"], [731, "TEL"]] as const)("how a seat works on chain %s", (chain, unit) => {
  it(`speaks of ${unit}`, () => {
    setDisplayChain(chain);
    render(<HowASeatWorks />);
    expect(document.body.textContent).toContain(`you add ${unit} to your lobby balance`);
    expect(document.body.textContent).toContain(`The buy-in moves ${unit} from your lobby balance`);
  });
});

describe("the claim in chips", () => {
  const show = async (): Promise<void> => {
    render(<GetStarted chainId={2017} me={ME} tables={[smallTable]} pickHref="#tables" signInHere />);
    await settle();
  };

  it("names the claim in chips, with the wallet's figure and the rate", async () => {
    await show();
    expect(screen.getByRole("button", { name: "Claim 50,000 chips" })).toBeTruthy();
    expect(screen.getByText("50,000 chips (0.005 TEL in your wallet)")).toBeTruthy();
    expect(screen.getByText(RATE)).toBeTruthy();
    expect(screen.getByText("Add chips in a table's cashier and pick a free seat.")).toBeTruthy();
  });

  it("words a claim on its way in chips", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path) => {
      if (path === "/api/faucet/claim") throw new ApiError("FAUCET_PENDING", "pending", 409);
      return { data: { enabled: true, amountWei: CLAIM_WEI.toString(), available: true, claim: null }, meta: undefined } as never;
    });
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Claim 50,000 chips" }));
    await settle();
    expect(screen.getByText("Your chips are on their way. This can take a minute.")).toBeTruthy();
  });

  it("shows neither on TEL", async () => {
    setDisplayChain(null);
    await show();
    expect(screen.getByRole("button", { name: "Claim 0.005 TEL" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/chips|in your wallet\)/);
  });
});

const session = { account: ADDRESS, decision: "ready", networkName: "Telcoin Adiri Testnet", wallet: CLAIM_WEI, lobby: 30_000n * CHIP, chain: { config: CONFIG } } as unknown as WalletSession;
const rules = { ...tableState().rules, minBuyIn: chips(2_000n), maxBuyIn: chips(10_000n) };
const txs = () => ({ txs: [], run: vi.fn(async () => true), runOutcome: vi.fn(async () => "included" as const) });

describe("the cashier in chips", () => {
  it("fills, shows and sends exact wei", async () => {
    render(<Cashier session={session} txs={txs()} config={CONFIG} atTable={null} rules={rules} />);
    expect((screen.getByTestId("add-tel-amount") as HTMLInputElement).value).toBe("20000");
    expect(screen.getByTestId("wallet-balance").textContent).toBe("50,000");
    expect(screen.getByTestId("lobby-balance").textContent).toBe("30,000");
    expect(screen.getByTestId("buy-in-range").textContent).toContain("2,000 to 10,000 chips");
    expect(screen.getByText(RATE)).toBeTruthy();
    expect(screen.getByTestId("add-wallet-note").textContent).toBe("20,000 chips (0.002 TEL in your wallet)");
    type("add-tel-amount", "2,500.5");
    fireEvent.click(screen.getByTestId("add-tel-button"));
    await settle();
    expect(depositCall).toHaveBeenCalledWith(expect.anything(), 2500n * CHIP + CHIP / 2n);
    type("withdraw-amount", "1000");
    expect(screen.getByTestId("withdraw-wallet-note").textContent).toBe("1,000 chips (0.0001 TEL in your wallet)");
    fireEvent.click(screen.getByTestId("withdraw-button"));
    await settle();
    expect(withdrawCall).toHaveBeenCalledWith(expect.anything(), 1000n * CHIP);
  });

  it("has no rate and no second figure on TEL", () => {
    setDisplayChain(null);
    render(<Cashier session={session} txs={txs()} config={CONFIG} atTable={null} rules={rules} />);
    type("withdraw-amount", "1");
    expect(screen.queryByTestId("add-wallet-note")).toBeNull();
    expect(screen.queryByTestId("withdraw-wallet-note")).toBeNull();
    expect(document.body.textContent).not.toMatch(/chips/);
  });
});

describe("table inputs in chips", () => {
  it("sends the typed buy-in as exact wei and never truncates it", () => {
    const onConfirm = vi.fn();
    render(<SitPanel seat={0} rules={rules} lobby={10_000n * CHIP} onConfirm={onConfirm} onCancel={vi.fn()} onOpenCashier={vi.fn()} />);
    expect((screen.getByTestId("sit-amount") as HTMLInputElement).value).toBe("2000");
    type("sit-amount", "1999.99999999999");
    fireEvent.click(screen.getByTestId("sit-confirm"));
    expect(screen.getByRole("alert").textContent).toBe("The buy-in must be from 2,000 to 10,000 chips.");
    type("sit-amount", "2,000.00000000001");
    fireEvent.click(screen.getByTestId("sit-confirm"));
    expect(onConfirm).toHaveBeenCalledWith(0, 2000n * CHIP + 1n);
  });

  it("sends a typed raise as exact wei, within the state's bounds", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={{ fold: true, check: false, call: chips(100n), raiseMin: chips(200n), raiseMax: chips(10_000n) }} onAct={onAct} betToMatch={100n * CHIP} />);
    const input = screen.getByTestId("act-raise-amount") as HTMLInputElement;
    expect(input.value).toBe("200");
    expect(input.getAttribute("placeholder")).toBe("200 to 10,000");
    expect(screen.getByTestId("act-call").textContent).toContain("100");
    type("act-raise-amount", "1,250");
    fireEvent.click(screen.getByTestId("act-raise"));
    expect(onAct).toHaveBeenCalledWith(3, 1250n * CHIP);
  });
});

describe("limits with a fraction finer than two decimals", () => {
  const limit = (100_005n * CHIP) / 1_000n;

  it("are quoted in full, so the quoted value is accepted and one below it refused", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={{ fold: true, check: true, call: null, raiseMin: limit.toString(), raiseMax: chips(10_000n) }} onAct={onAct} />);
    const input = screen.getByTestId("act-raise-amount") as HTMLInputElement;
    expect(input.value).toBe("100.005");
    expect(input.getAttribute("placeholder")).toBe("100.005 to 10,000");
    type("act-raise-amount", "100");
    fireEvent.click(screen.getByTestId("act-raise"));
    expect(screen.getByTestId("act-error").textContent).toBe("The smallest bet is 100.005 chips.");
    expect(onAct).not.toHaveBeenCalled();
    type("act-raise-amount", "100.005");
    fireEvent.click(screen.getByTestId("act-raise"));
    expect(onAct).toHaveBeenCalledWith(3, limit);
  });

  it("are quoted in full in the buy-in sheet, the cashier and the lobby list", async () => {
    const fine = { ...rules, minBuyIn: limit.toString() };
    const sit = render(<SitPanel seat={0} rules={fine} lobby={0n} onConfirm={vi.fn()} onCancel={vi.fn()} onOpenCashier={vi.fn()} />);
    expect(sit.container.textContent).toContain("Buy-in (chips, 100.005 to 10,000)");
    expect(sit.container.textContent).toContain("Your lobby balance is 100.005 chips short.");
    type("sit-amount", "100");
    fireEvent.click(screen.getByTestId("sit-confirm"));
    expect(screen.getByRole("alert").textContent).toBe("The buy-in must be from 100.005 to 10,000 chips.");
    cleanup();
    render(<Cashier session={session} txs={txs()} config={CONFIG} atTable={null} rules={fine} />);
    expect(screen.getByTestId("buy-in-range").textContent).toContain("100.005 to 10,000 chips");
    cleanup();
    const table = { ...smallTable, minBuyIn: limit.toString() };
    vi.mocked(loadTables).mockResolvedValue([table]);
    render(<Lobby initialTables={[table]} me={null} networkName="Telcoin Adiri Testnet" chainId={2017} />);
    await settle();
    expect(screen.getByTestId("lobby-buyin").textContent).toBe("Buy-in (chips) 100.005 – 10,000");
  });
});
