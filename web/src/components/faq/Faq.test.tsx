import { ADIRI_FAUCET_URL, type FaucetView, type MyAccount } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "../../lib/api";
import { lobbyTable, TEL } from "../../lib/lobby/fixtures";
import { loadBalances, loadTables } from "../../lib/lobby/load";
import { resolveWallet, type Eip1193Provider } from "../../lib/wallet";
import { Lobby } from "../lobby/Lobby";

const shared = vi.hoisted(() => ({ ensure: vi.fn() }));
vi.mock("@telcoinpoker/shared", async (original) => ({ ...(await original<object>()), ensureTelcoinNetwork: shared.ensure }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../../lib/api", async (original) => ({ ...(await original<object>()), apiRequest: vi.fn() }));
vi.mock("../../lib/lobby/load", () => ({ loadTables: vi.fn(), loadBalances: vi.fn() }));
vi.mock("../../lib/wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));

const ME: MyAccount = { address: "0x00000000000000000000000000000000000000d4", profile: { bot: false, username: "bob", country: "US", memberSince: "2026-12-01T00:00:00.000Z", showOnLeaderboards: true } };
const CLAIM = { amountWei: (TEL / 200n).toString(), txHash: `0x${"ab".repeat(32)}`, claimedAt: "2026-12-22T00:00:00.000Z" } as const;
const OFFER: FaucetView = { enabled: true, amountWei: CLAIM.amountWei, available: true, claim: null };
let chainId = "0x7e1";
let faucet = OFFER;
let account: string = ME.address;
const provider: Eip1193Provider = { request: async ({ method }) => (method === "eth_chainId" ? chainId : [account]) };

beforeEach(() => {
  vi.useFakeTimers();
  chainId = "0x7e1";
  faucet = OFFER;
  account = ME.address;
  vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
  vi.mocked(loadTables).mockResolvedValue([lobbyTable(1, 0)]);
  vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: 0n });
  vi.mocked(apiRequest).mockImplementation(async (path) => ({ data: path === "/api/faucet" ? faucet : CLAIM, meta: undefined }) as never);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const settle = (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(10)));
async function show(me: MyAccount | null = ME, chain: number | null = 2017): Promise<void> {
  render(<Lobby initialTables={[lobbyTable(1, 0)]} me={me} networkName={null} chainId={chain} />);
  await settle();
}
const check = () => within(screen.getByTestId("setup-check"));
const steps = () => within(screen.getByTestId("get-started"));
const found = (): string | null => screen.getByTestId("setup-check").getAttribute("data-found");

describe("the setup check", () => {
  it("without a wallet, leads to one", async () => {
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    await show(null);
    expect(check().getByRole("link", { name: "Get MetaMask" }).getAttribute("href")).toBe("https://metamask.io/download/");
  });

  it("puts the wallet on Adiri, and goes on to the next problem", async () => {
    chainId = "0x1";
    await show(null);
    expect(found()).toBe("network");
    shared.ensure.mockImplementation(async () => void (chainId = "0x7e1"));
    fireEvent.click(check().getByRole("button", { name: "Switch to Adiri" }));
    await settle();
    expect(shared.ensure).toHaveBeenCalledOnce();
    expect(found()).toBe("signIn");
    expect(check().getByRole("button", { name: "Sign in with your wallet" })).toBeTruthy();
  });

  it("claims for an account without chips, and the get-started steps know it at once", async () => {
    await show();
    expect(found()).toBe("getTel");
    expect(steps().getByRole("button", { name: /^Claim / })).toBeTruthy();
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: TEL });
    fireEvent.click(check().getByRole("button", { name: /^Claim / }));
    await settle();
    expect(steps().queryByRole("button", { name: /^Claim / })).toBeNull();
    expect(check().getByRole("link", { name: /at table 1$/ }).getAttribute("href")).toBe("/table/1");
  });

  it("is one claim with the steps' button, and says it was sent while the balance is still being read", async () => {
    await show();
    let answer: (value: never) => void = () => undefined;
    vi.mocked(apiRequest).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    vi.mocked(loadBalances).mockReturnValue(new Promise(() => undefined));
    fireEvent.click(check().getByRole("button", { name: /^Claim / }));
    await settle();
    const sending = screen.getAllByRole<HTMLButtonElement>("button", { name: "Sending your test TEL…" });
    expect(sending.map((b) => b.disabled)).toEqual([true, true]);
    answer({ data: CLAIM, meta: undefined } as never);
    await settle();
    expect(check().getByText(/^Your claim was sent/)).toBeTruthy();
    expect(check().getByRole("link", { name: "See the transaction" })).toBeTruthy();
    expect(check().queryByText(/has used its claim/)).toBeNull();
  });

  it("notices that the wallet is on another account than the signed-in one", async () => {
    account = "0x00000000000000000000000000000000000000ff";
    await show();
    expect(found()).toBe("otherAccount");
    expect(check().getByRole("button", { name: "Sign in with your wallet" })).toBeTruthy();
  });

  it("sends an account that has used its claim to the public faucet", async () => {
    faucet = { ...OFFER, claim: CLAIM };
    await show();
    expect(check().getByRole("link", { name: "Open the Adiri faucet" }).getAttribute("href")).toBe(ADIRI_FAUCET_URL);
  });

  it("stays when the get-started steps are gone, and shows both balances", async () => {
    vi.mocked(loadTables).mockResolvedValue([lobbyTable(1, 2)]);
    vi.mocked(loadBalances).mockResolvedValue({ lobby: TEL, wallet: 2n * TEL });
    render(<Lobby initialTables={[lobbyTable(1, 2)]} me={ME} networkName={null} chainId={2017} />);
    await settle();
    expect(screen.queryByTestId("get-started")).toBeNull();
    expect(found()).toBe("seated");
    expect(check().getByText("Lobby balance").parentElement?.textContent).toContain("1");
    expect(check().getByText("In your wallet").parentElement?.textContent).toContain("2");
  });
});

describe("the common questions", () => {
  it("start closed, each with a question and an answer", async () => {
    await show(null);
    const all = [...document.querySelectorAll("#faq details")];
    expect(all.length).toBeGreaterThan(0);
    for (const one of all) {
      expect(one.hasAttribute("open")).toBe(false);
      expect(one.querySelector("summary")?.textContent).toMatch(/\?$/);
      expect(one.querySelector("div")?.textContent).toBeTruthy();
    }
  });

  it("link only to parts of the page that exist", async () => {
    await show(null);
    const inPage = [...document.querySelectorAll<HTMLAnchorElement>('#faq a[href^="#"]')];
    expect(inPage.length).toBeGreaterThan(0);
    for (const link of inPage) expect(document.querySelector(link.getAttribute("href") ?? "")).not.toBeNull();
  });

  it("say plainly that the operator can see live cards, and claim no more than v1 does", async () => {
    await show(null);
    const text = document.querySelector("#faq")?.textContent ?? "";
    expect(text).toContain("Yes, in this version the operator's server can see live cards.");
    expect(text).not.toMatch(/provably|trustless|gasless|instant|cannot see|real money|licen[cs]ed/i);
  });

  it("are not there for another chain, where the testnet words would be wrong", async () => {
    await show(null, 2018);
    expect(document.querySelector("#faq")).toBeNull();
  });
});
