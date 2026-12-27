import { ADIRI_FAUCET_URL, metaMaskDeepLink, WalletRequestPendingError, type ApiErrorCode, type FaucetView, type LobbyTableView, type MyAccount } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "../../lib/api";
import { lobbyTable, TEL } from "../../lib/lobby/fixtures";
import { amountLabel } from "../../lib/table/amounts";
import { loadBalances } from "../../lib/lobby/load";
import { resolveWallet, type Eip1193Provider } from "../../lib/wallet";
import { useOnboarding } from "../../lib/onboarding/useOnboarding";
import { GetStarted } from "./GetStarted";
import { onboardingNetwork } from "./OnboardingScope";

const shared = vi.hoisted(() => ({ ensure: vi.fn() }));
vi.mock("@telcoinpoker/shared", async (original) => ({ ...(await original<object>()), ensureTelcoinNetwork: shared.ensure }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../../lib/api", async (original) => ({ ...(await original<object>()), apiRequest: vi.fn() }));
vi.mock("../../lib/lobby/load", () => ({ loadBalances: vi.fn() }));
vi.mock("../../lib/wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));

const ADDRESS = "0x00000000000000000000000000000000000000d4";
const ME: MyAccount = { address: ADDRESS, profile: { bot: false, username: "bob", country: "US", memberSince: "2026-12-01T00:00:00.000Z", showOnLeaderboards: true } };
const HASH = `0x${"ab".repeat(32)}` as const;
const EXPLORER_TX = `https://adiri.telscan.io/tx/${HASH}`;
/** The server's smallest claim; the page takes the amount from the view. */
const CLAIM_WEI = TEL / 200n;
const AMOUNT = amountLabel(CLAIM_WEI);
const CLAIM = { amountWei: CLAIM_WEI.toString(), txHash: HASH, claimedAt: "2026-12-22T00:00:00.000Z" };
const OFFER: FaucetView = { enabled: true, amountWei: CLAIM_WEI.toString(), available: true, claim: null };

let chainId = "0x7e1";
let faucet: FaucetView = OFFER;
let post: () => Promise<unknown>;

const provider: Eip1193Provider = {
  request: async ({ method }) => (method === "eth_chainId" ? chainId : [ADDRESS]),
};
const found = { provider, wallets: [{ provider: provider as never, info: { uuid: "1", name: "MetaMask", icon: "", rdns: "io.metamask" } }] };

const settle = (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(10)));
const SILENT_LINE = "No request on your screen? Open your wallet app and look for it there.";

async function show(me: MyAccount | null = ME, tables: LobbyTableView[] = [lobbyTable(1, 0)]): Promise<void> {
  render(<GetStarted chainId={2017} me={me} tables={tables} pickHref="#tables" signInHere />);
  await settle();
}

const step = (id: string) => within(screen.getByTestId(`step-${id}`));
const stateOf = (id: string): string | null => screen.getByTestId(`step-${id}`).getAttribute("data-state");
/** What a reader sees of a step: everything outside a hidden box, without the icon. */
const seen = (id: string): string => {
  const copy = screen.getByTestId(`step-${id}`).cloneNode(true) as HTMLElement;
  copy.querySelectorAll("[hidden], svg").forEach((gone) => gone.remove());
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
};
const claimButton = () => screen.queryByRole("button", { name: `Claim ${AMOUNT}` });

beforeEach(() => {
  vi.useFakeTimers();
  chainId = "0x7e1";
  faucet = OFFER;
  post = async () => CLAIM;
  vi.mocked(resolveWallet).mockResolvedValue(found);
  vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: 0n });
  vi.mocked(apiRequest).mockImplementation(async (path, options) => {
    if (path === "/api/faucet") return { data: faucet, meta: undefined } as never;
    if (path === "/api/faucet/claim" && options?.method === "POST") return { data: await post(), meta: undefined } as never;
    throw new Error(`unexpected ${path}`);
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
});

describe("GetStarted without a wallet", () => {
  beforeEach(() => vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] }));

  it("offers sign-in from this browser on a phone", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile");
    await show(null);
    expect(screen.getByRole("button", { name: "Sign in with your wallet" })).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("links to the MetaMask download and, for a phone, into the MetaMask app", async () => {
    await show(null);
    expect(stateOf("wallet")).toBe("attention");
    expect(step("wallet").getByText("Needs attention")).toBeTruthy();
    const install = step("wallet").getByRole("link", { name: "Install MetaMask" });
    expect(install.getAttribute("href")).toBe("https://metamask.io/download/");
    expect(install.getAttribute("target")).toBe("_blank");
    expect(install.getAttribute("rel")).toBe("noopener noreferrer");
    expect(step("wallet").getByRole("link", { name: "Open this page in MetaMask" }).getAttribute("href")).toBe(metaMaskDeepLink(window.location.href));
    expect(screen.getByText(/reload this page/i)).toBeTruthy();
    expect(step("wallet").getByText(/none was found/)).toBeTruthy();
    expect(step("wallet").getByRole("link", { name: "Try a practice hand first." }).getAttribute("href")).toBe("/practice");
    expect(screen.queryByRole("button", { name: "Add Adiri to my wallet" })).toBeNull();
    expect(screen.queryByTestId("login-button")).toBeNull();
  });
});

describe("GetStarted on a phone without a wallet in the page", () => {
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
  beforeEach(() => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
  });
  afterEach(() => void vi.restoreAllMocks());

  it("asks a signed-in player for no wallet and no network, and leads on to a table", async () => {
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: TEL });
    await show();
    expect(screen.queryByTestId("step-wallet")).toBeNull();
    expect(screen.queryByTestId("step-network")).toBeNull();
    expect(screen.queryByRole("link", { name: /MetaMask/ })).toBeNull();
    expect(screen.queryByText(/reload|Needs attention/)).toBeNull();
    expect(screen.getByText("3 of 4 done")).toBeTruthy();
    expect(screen.getByTestId("step-play").getAttribute("data-open")).toBe("true");
  });

  it("offers a visitor sign-in through MetaMask first and installing second, with no reload", async () => {
    await show(null);
    expect(stateOf("wallet")).toBe("todo");
    expect(step("wallet").getByTestId("login-button")).toBeTruthy();
    expect(screen.getAllByTestId("login-button")).toHaveLength(1);
    expect(step("wallet").getByRole("link", { name: "Install MetaMask" }).classList.contains("btn-secondary")).toBe(true);
    expect(screen.queryByText(/reload/)).toBeNull();
    expect(screen.queryByTestId("step-network")).toBeNull();
    expect(screen.getByText("0 of 4 done")).toBeTruthy();
  });
});

describe("GetStarted signed in with no wallet to be seen, on a desktop", () => {
  it("shows no wallet warning and no install link", async () => {
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    await show();
    expect(screen.queryByTestId("step-wallet")).toBeNull();
    expect(screen.queryByTestId("step-network")).toBeNull();
    expect(screen.queryByRole("link", { name: "Install MetaMask" })).toBeNull();
  });
});

describe("GetStarted progress", () => {
  const rail = (name: string) => screen.getByRole("img", { name });
  const segments = (name: string): (string | null)[] => [...rail(name).children].map((s) => s.getAttribute("data-state"));

  it("counts nothing done for a visitor without a wallet", async () => {
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    await show(null);
    expect(screen.getByText("0 of 5 done")).toBeTruthy();
    expect(segments("0 of 5 steps done")).toEqual(["current", "todo", "todo", "todo", "todo"]);
  });

  it("counts the finished steps that a signed-in player no longer sees", async () => {
    await show();
    expect(screen.queryByTestId("step-wallet")).toBeNull();
    expect(screen.getByText("3 of 5 done")).toBeTruthy();
    expect(segments("3 of 5 steps done")).toEqual(["done", "done", "done", "current", "todo"]);
  });

  it("leaves only play when everything before it is done", async () => {
    vi.mocked(loadBalances).mockResolvedValue({ lobby: TEL, wallet: 0n });
    await show();
    expect(screen.getByText("4 of 5 done")).toBeTruthy();
    expect(segments("4 of 5 steps done")).toEqual(["done", "done", "done", "done", "current"]);
  });

  it("states no step as done while a signed-in player's wallet is still being read", async () => {
    let answer: (id: string) => void = () => undefined;
    const chain = new Promise<string>((resolve) => (answer = resolve));
    const spy = vi.spyOn(provider, "request").mockImplementation(async ({ method }) => (method === "eth_chainId" ? chain : [ADDRESS]));
    await show();
    const count = () => screen.getByTestId("get-started").querySelector<HTMLElement>("h2 + p")!;
    // The line keeps its space, so nothing moves when the number arrives.
    expect(count().style.visibility).toBe("hidden");
    expect(segments("Checking your progress")).toEqual(["unknown", "unknown", "unknown", "unknown", "unknown"]);
    await act(async () => answer("0x1"));
    await settle();
    expect(count().style.visibility).toBe("");
    expect(count().textContent).toBe("2 of 5 done");
    expect(segments("2 of 5 steps done")).toEqual(["done", "current", "done", "todo", "todo"]);
    spy.mockRestore();
  });

  it("offers no practice hand once a wallet is found", async () => {
    await show(null);
    expect(screen.queryByRole("link", { name: "Try a practice hand first." })).toBeNull();
  });

  it("points someone new to poker at how to play, under the box of steps", async () => {
    await show(null);
    const link = screen.getByRole("link", { name: "New to poker? How to play" });
    expect(link.getAttribute("href")).toBe("/learn");
    expect(screen.getByTestId("get-started").contains(link)).toBe(false);
    expect(screen.getByTestId("get-started").compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("GetStarted network and sign-in", () => {
  it("names the wallet and offers to add Adiri when it is on another chain", async () => {
    chainId = "0x1";
    shared.ensure.mockImplementation(async () => void (chainId = "0x7e1"));
    await show(null);
    expect(step("wallet").getByText("MetaMask found.")).toBeTruthy();
    expect(stateOf("network")).toBe("todo");
    fireEvent.click(screen.getByRole("button", { name: "Add Adiri to my wallet" }));
    await settle();
    expect(shared.ensure).toHaveBeenCalledOnce();
    expect(stateOf("network")).toBe("done");
  });

  it("says so when the wallet refuses", async () => {
    chainId = "0x1";
    shared.ensure.mockRejectedValue(Object.assign(new Error("no"), { code: 4001 }));
    await show(null);
    fireEvent.click(screen.getByRole("button", { name: "Add Adiri to my wallet" }));
    await settle();
    expect(stateOf("network")).toBe("attention");
    expect(step("network").getByText("You declined in your wallet. Adiri was not added.")).toBeTruthy();
  });

  it("shows that it waits for the wallet, points to the app after 8 seconds, and asks only once", async () => {
    chainId = "0x1";
    let answer: () => void = () => undefined;
    shared.ensure.mockImplementation(() => new Promise<void>((resolve) => (answer = () => resolve(void (chainId = "0x7e1")))));
    await show(null);
    fireEvent.click(screen.getByRole("button", { name: "Add Adiri to my wallet" }));
    await settle();
    const waiting = step("network").getByRole<HTMLButtonElement>("button", { name: "Waiting for your wallet…" });
    expect(waiting.disabled).toBe(true);
    await act(async () => void (await vi.advanceTimersByTimeAsync(7_000)));
    expect(screen.queryByText(SILENT_LINE)).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect(step("network").getByText(SILENT_LINE)).toBeTruthy();
    fireEvent.click(waiting);
    await settle();
    expect(shared.ensure).toHaveBeenCalledOnce();
    await act(async () => answer());
    await settle();
    expect(screen.queryByText(SILENT_LINE)).toBeNull();
    expect(stateOf("network")).toBe("done");
  });

  it.each([
    ["the network request", () => shared.ensure.mockRejectedValue(new WalletRequestPendingError())],
    ["the connection request", () => vi.spyOn(provider, "request").mockImplementation(async ({ method }) => {
      if (method === "eth_requestAccounts") throw { code: -32002, message: "Request of type 'wallet_requestPermissions' already pending." };
      return method === "eth_chainId" ? chainId : [ADDRESS];
    })],
  ])("says that the wallet already has a request open, for %s", async (_name, arrange) => {
    chainId = "0x1";
    const spy = arrange();
    await show(null);
    fireEvent.click(screen.getByRole("button", { name: "Add Adiri to my wallet" }));
    await settle();
    expect(step("network").getByRole("alert").textContent).toBe("Your wallet already has a request open. Open your wallet app and answer it.");
    expect(step("network").getByRole<HTMLButtonElement>("button", { name: "Add Adiri to my wallet" }).disabled).toBe(false);
    if (spy !== shared.ensure) spy.mockRestore();
  });

  it("offers the sign-in button to a visitor and claims nothing before sign-in", async () => {
    await show(null);
    expect(screen.getByTestId("login-button")).toBeTruthy();
    expect(claimButton()).toBeNull();
    expect(step("tel").getByText("Sign in first, then claim your free TEL here.")).toBeTruthy();
  });

  it("shows nothing for a chain that is not Adiri", async () => {
    render(<GetStarted chainId={731} me={null} tables={[]} pickHref="/" signInHere />);
    await settle();
    expect(screen.queryByTestId("get-started")).toBeNull();
  });
});

describe("GetStarted shows one step in full", () => {
  const ORDER = ["wallet", "network", "signIn", "tel", "play"] as const;
  const open = (): string[] => ORDER.filter((id) => screen.queryByTestId(`step-${id}`)?.getAttribute("data-open") === "true");

  it("ticks a finished step, shows the first one not done, and names the later ones", async () => {
    await show(null);
    expect(open()).toEqual(["signIn"]);
    expect(seen("wallet")).toBe("Wallet Done");
    expect(seen("network")).toBe("Network Done");
    expect(seen("signIn")).toContain("One signature. No gas and no transaction.");
    expect(seen("tel")).toBe("Get free TEL To do");
    expect(seen("play")).toBe("Play To do");
    expect(screen.queryByRole("link", { name: "Pick a table" })).toBeNull();
    // The hidden words are still in the page, for the browser proof that reads them.
    expect(screen.getByTestId("step-wallet").textContent).toContain("MetaMask found.");
    expect(screen.getByTestId("step-wallet").querySelector("svg")).not.toBeNull();
    expect(screen.getByTestId("step-play").querySelector("svg")).toBeNull();
  });

  it("keeps the sign-in button while the network step is open, since signing in adds the network", async () => {
    chainId = "0x1";
    await show(null);
    expect(open()).toEqual(["network"]);
    expect(screen.getByTestId("login-button")).toBeTruthy();
    expect(seen("signIn")).not.toContain("One signature");
    expect(seen("network")).toContain("Your wallet still needs");
  });

  it("opens the wallet step first", async () => {
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    await show(null);
    expect(open()).toEqual(["wallet"]);
    expect(seen("network")).toBe("Network To do");
  });

  it("keeps the visible words of a visitor without a wallet few", async () => {
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    await show(null);
    const copy = screen.getByTestId("get-started").cloneNode(true) as HTMLElement;
    copy.querySelectorAll("[hidden], svg").forEach((gone) => gone.remove());
    copy.querySelectorAll("*").forEach((element) => element.append(" "));
    const words = (copy.textContent ?? "").split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
    // 55 since 2026-12-25 (was 50): the box gained the count "0 of 5 done" (4 words) and the link to the practice table.
    // The wallet sentence was once cut to fit 50 and no longer said that a wallet is needed, which a newcomer has to read.
    expect(words.length).toBeLessThanOrEqual(55);
  });

  it("offers the claim to a signed-in player while the network step is the open one", async () => {
    chainId = "0x1";
    await show();
    expect(open()).toEqual(["network"]);
    expect(claimButton()).not.toBeNull();
    expect(seen("tel")).not.toContain("Test TEL has no value");
  });

  // A balance is never hidden, whichever step is open.
  it("shows a signed-in player the balance while the network step is the open one", async () => {
    chainId = "0x1";
    await show();
    expect(open()).toEqual(["network"]);
    expect(seen("tel")).toMatch(/Your wallet holds|lobby balance|cannot be read|Checking your balance/);
  });

  it("offers an unused claim to a player whose wallet already holds enough", async () => {
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: TEL });
    await show();
    expect(stateOf("tel")).toBe("done");
    expect(screen.getByTestId("step-tel").getAttribute("data-open")).toBe("false");
    expect(claimButton()).not.toBeNull();
  });
});

describe("GetStarted test TEL", () => {
  const SENDS = "This site sends them to your wallet. You do not need a faucet.";

  /** The second source is a link in a sentence, not a button. */
  function secondSource(): void {
    const link = step("tel").getByRole("link", { name: "Telcoin's public Adiri faucet" });
    expect(link.getAttribute("href")).toBe(ADIRI_FAUCET_URL);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.classList.contains("btn")).toBe(false);
    expect(link.parentElement?.textContent).toBe("Telcoin's public Adiri faucet, a separate site, also sends test TEL.");
  }

  it("says that this site sends the chips, while the account has not claimed", async () => {
    await show();
    expect(step("tel").getByText(SENDS)).toBeTruthy();
  });

  it("does not say so once the account has claimed", async () => {
    faucet = { ...OFFER, claim: CLAIM };
    await show();
    expect(step("tel").queryByText(SENDS)).toBeNull();
  });

  it("does not say so where the server's claim is off", async () => {
    faucet = { enabled: false, amountWei: "0", available: false, claim: null };
    await show();
    expect(step("tel").queryByText(SENDS)).toBeNull();
  });

  it("claims, shows progress, then the new balance and the transaction", async () => {
    let finish: (value: unknown) => void = () => undefined;
    post = () => new Promise((resolve) => (finish = resolve));
    await show();
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: TEL });
    fireEvent.click(claimButton()!);
    await settle();
    expect(step("tel").getByRole("button", { name: "Sending your TEL…" }).hasAttribute("disabled")).toBe(true);
    expect(step("tel").getByRole("status").getAttribute("aria-live")).toBe("polite");
    await act(async () => finish(CLAIM));
    await settle();
    expect(stateOf("tel")).toBe("done");
    expect(step("tel").getByText(`Your wallet holds ${amountLabel(TEL)}.`)).toBeTruthy();
    // Done, so the step is one line now; what it said stays in the page.
    expect(screen.getByTestId("step-tel").getAttribute("data-open")).toBe("false");
    expect(step("tel").getByRole("status").textContent).toBe(`Sent ${AMOUNT}.`);
    expect(step("tel").getByRole("link", { name: "See the transaction" }).getAttribute("href")).toBe(EXPLORER_TX);
    expect(screen.queryByRole("button", { name: `Claim ${AMOUNT}`, hidden: true })).toBeNull();
    expect(step("tel").getByText(/has no value/)).toBeTruthy();
  });

  it("says when a claim is still short of a buy-in, and offers the public faucet", async () => {
    await show();
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: CLAIM_WEI });
    fireEvent.click(claimButton()!);
    await settle();
    expect(stateOf("tel")).toBe("attention");
    expect(step("tel").getByText(/less than the smallest buy-in/)).toBeTruthy();
    secondSource();
  });

  const refusals: [ApiErrorCode, string][] = [
    ["FAUCET_UNAVAILABLE", "The claim is out of test TEL for today."],
    ["UNAUTHENTICATED", "Your sign-in ended. Sign in again, then claim."],
    ["INTERNAL", "Something broke."],
  ];
  it("keeps the server's words for a rate limit, which say whether the wait is a moment or a day", async () => {
    const words = "Too many claims from your network today. Please try again tomorrow.";
    post = async () => {
      throw new ApiError("RATE_LIMITED", words, 429);
    };
    await show();
    fireEvent.click(claimButton()!);
    await settle();
    expect(step("tel").getByRole("status").textContent).toContain(words);
  });

  it.each(refusals)("says in plain words what %s means", async (code, words) => {
    post = async () => {
      throw new ApiError(code, "Something broke.", 400);
    };
    await show();
    fireEvent.click(claimButton()!);
    await settle();
    expect(step("tel").getByRole("status").textContent).toContain(words);
  });

  it("offers the public faucet when the claim is out for today", async () => {
    faucet = { ...OFFER, available: false };
    await show();
    expect(claimButton()).toBeNull();
    expect(step("tel").getByText("The claim is out of test TEL for today.")).toBeTruthy();
    expect(step("tel").queryByText("This site sends them to your wallet. You do not need a faucet.")).toBeNull();
    secondSource();
    expect(stateOf("tel")).toBe("attention");
  });

  it("says that the network has used its claims, and offers no button that would be refused", async () => {
    faucet = { ...OFFER, available: false, networkLimited: true };
    await show();
    expect(claimButton()).toBeNull();
    expect(step("tel").getByText("Too many claims from your network today. You can claim again after 00:00 UTC.")).toBeTruthy();
    secondSource();
  });

  it("shows the earlier claim when the server says this account has claimed", async () => {
    post = async () => {
      faucet = { ...OFFER, claim: CLAIM };
      throw new ApiError("FAUCET_CLAIMED", "Claimed.", 409);
    };
    await show();
    fireEvent.click(claimButton()!);
    await settle();
    expect(step("tel").getByText(`This account has already claimed its ${AMOUNT}.`)).toBeTruthy();
    expect(step("tel").getByRole("link", { name: "See the transaction" }).getAttribute("href")).toBe(EXPLORER_TX);
    expect(claimButton()).toBeNull();
  });

  it("shows the server's words when the claim is spent but no transfer arrived (it failed and is not tried again)", async () => {
    const words = "The transfer of test TEL to this wallet failed and will not be tried again.";
    post = async () => {
      throw new ApiError("FAUCET_CLAIMED", words, 409);
    };
    await show();
    fireEvent.click(claimButton()!);
    await settle();
    expect(step("tel").getByText("The transfer of test TEL to this wallet failed and will not be tried again.")).toBeTruthy();
    // The page points to the public faucet itself, once, so it must not say the opposite, and it gives the link.
    expect(step("tel").queryByText("This site sends them to your wallet. You do not need a faucet.")).toBeNull();
    secondSource();
  });

  const FAILED_LINE = "The transfer of test TEL to this wallet failed and will not be tried again.";
  it.each([
    ["is short of a buy-in", 0n, "attention", true],
    ["has enough without it", TEL, "done", true],
    ["is short while the claim is out for today", 0n, "attention", false],
  ])("says that the claim failed, and offers no button, on every load, to a player who %s", async (_name, wallet, state, available) => {
    faucet = { ...OFFER, available, failed: true };
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet });
    for (let load = 0; load < 2; load++) {
      cleanup();
      await show();
      // What became of the claim shows also once the step is done.
      expect(step("tel").getByRole("status").textContent).toBe(FAILED_LINE);
      expect(screen.queryByRole("button", { name: /Claim/, hidden: true })).toBeNull();
      expect(step("tel").queryByText(/out of test TEL/)).toBeNull();
      expect(step("tel").queryByText(SENDS)).toBeNull();
      secondSource();
      expect(stateOf("tel")).toBe(state);
    }
  });

  it("promises no claim to a visitor when the server offers none", async () => {
    faucet = { enabled: false, amountWei: "0", available: false, claim: null };
    await show(null);
    expect(step("tel").getByText("Sign in first to see your balance.")).toBeTruthy();
    expect(step("tel").queryByText("Sign in first, then claim your free TEL here.")).toBeNull();
  });

  it.each([
    ["says it is off", { enabled: false, amountWei: "0", available: false, claim: null } satisfies FaucetView],
    ["refuses with FAUCET_OFF", OFFER],
  ])("shows only the public faucet link when the server %s", async (name, view) => {
    faucet = view;
    post = async () => {
      faucet = { enabled: false, amountWei: "0", available: false, claim: null };
      throw new ApiError("FAUCET_OFF", "Off.", 404);
    };
    await show();
    if (name === "refuses with FAUCET_OFF") {
      fireEvent.click(claimButton()!);
      await settle();
    }
    expect(screen.queryByRole("button", { name: /Claim/ })).toBeNull();
    expect(step("tel").getByRole("status").textContent).toBe("");
    expect(step("tel").getByRole("link", { name: "Get test TEL at the Adiri faucet" })).toBeTruthy();
  });

  it("treats a server without the route as a faucet that is off", async () => {
    vi.mocked(apiRequest).mockRejectedValue(new ApiError("NOT_FOUND", "Not found.", 404));
    await show();
    expect(claimButton()).toBeNull();
    expect(step("tel").getByRole("link", { name: "Get test TEL at the Adiri faucet" })).toBeTruthy();
  });

  it("is done with a lobby balance", async () => {
    vi.mocked(loadBalances).mockResolvedValue({ lobby: TEL, wallet: 0n });
    await show();
    expect(stateOf("tel")).toBe("done");
    expect(step("tel").getByText(/^You have [\d,.]+ TEL in your lobby balance\.$/)).toBeTruthy();
  });
});

describe("GetStarted right after signing in", () => {
  it("offers the claim before the wallet and the balances have answered", async () => {
    vi.mocked(resolveWallet).mockReturnValue(new Promise(() => undefined));
    vi.mocked(loadBalances).mockReturnValue(new Promise(() => undefined));
    await show();
    expect(claimButton()).not.toBeNull();
    expect(step("tel").getByText("Checking your balance…")).toBeTruthy();
  });

  it("a seated player sees no steps flash by while the facts come in", async () => {
    vi.mocked(resolveWallet).mockReturnValue(new Promise(() => undefined));
    await show(ME, [lobbyTable(1, 2)]);
    expect(screen.queryByTestId("get-started")).toBeNull();
  });
});

describe("GetStarted when finished", () => {
  it("leads to the table list until the player is seated, then goes away", async () => {
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: TEL });
    await show(ME, [lobbyTable(1, 0)]);
    expect(step("signIn").getByText("Signed in as bob.")).toBeTruthy();
    expect(step("play").getByRole("link", { name: "Pick a table" }).getAttribute("href")).toBe("#tables");
    // Signing in took a wallet on the right network, so those two steps are out of the way of the chips.
    expect(screen.queryByTestId("step-wallet")).toBeNull();
    expect(screen.queryByTestId("step-network")).toBeNull();
    cleanup();
    await show(ME, [lobbyTable(1, 2)]);
    expect(screen.queryByTestId("get-started")).toBeNull();
  });

  // The steps stay for a seated player only while one of them needs something, here the network.
  it.each([["sits", lobbyTable(1, 2), "You are seated."]])("tells the player who %s just that, in the chips and the play step", async (_name, table, words) => {
    chainId = "0x1";
    await show(ME, [table]);
    // What a player's seat is now is told whichever step is open.
    expect(seen("tel")).toContain(words);
    expect(seen("play")).toContain(words);
    expect(step("play").getByRole("link", { name: "Return to your seat" }).getAttribute("href")).toBe("/table/1");
    expect(screen.getByTestId("step-play").getAttribute("data-open")).toBe("false");
    expect(stateOf("play")).toBe("done");
  });

  it.each([
    ["a real seat", lobbyTable(1, 2), false],
    ["a held seat", lobbyTable(1, 1, { held: [{ seat: 1, username: "bob" }] }), true],
  ])("knows %s from the other kind", async (_name, table, held) => {
    const { result } = renderHook(() => useOnboarding(onboardingNetwork(2017)!, ME, [table]));
    await settle();
    expect(result.current.seatedAt).toBe(1);
    expect(result.current.seatHeld).toBe(held);
  });

  // A held seat is not a seat taken: the player may still lack the chips for it.
  const heldTable = () => lobbyTable(1, 1, { held: [{ seat: 1, username: "bob" }] });

  function seatIsHeld(): void {
    expect(seen("play")).toContain("A seat is held for you.");
    // The way back shows whether or not this step is the open one.
    expect(step("play").getByRole("link", { name: "Return to your seat" }).getAttribute("href")).toBe("/table/1");
    expect(stateOf("play")).toBe("todo");
  }

  it("stays for the player a seat is held for who has no chips, and offers the claim", async () => {
    await show(ME, [heldTable()]);
    expect(screen.queryByTestId("get-started")).not.toBeNull();
    expect(stateOf("tel")).toBe("todo");
    expect(claimButton()).not.toBeNull();
    expect(step("tel").getByText(`Your wallet holds ${amountLabel(0n)}.`)).toBeTruthy();
    seatIsHeld();
  });

  it("shows the chips step as done to the player a seat is held for who has enough", async () => {
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: TEL });
    await show(ME, [heldTable()]);
    expect(stateOf("tel")).toBe("done");
    expect(step("tel").getByText(`Your wallet holds ${amountLabel(TEL)}.`)).toBeTruthy();
    seatIsHeld();
  });
});

describe("a claim that is on its way", () => {
  const PENDING_LINE = "Your TEL is on its way. This can take a minute.";
  const SLOW_LINE = "Still on its way. This page keeps checking.";
  const reads = (): number => vi.mocked(apiRequest).mock.calls.filter(([path]) => path === "/api/faucet").length;
  const posts = () => vi.mocked(apiRequest).mock.calls.filter(([path]) => path === "/api/faucet/claim");
  const later = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  async function pressClaim(): Promise<void> {
    post = async () => {
      // While the transfer is unconfirmed the server has nothing more to offer this account.
      faucet = { ...OFFER, available: false };
      throw new ApiError("FAUCET_PENDING" satisfies ApiErrorCode, "pending", 409);
    };
    await show();
    fireEvent.click(claimButton()!);
    await settle();
  }

  it("says so, reads the faucet again, and shows the claim once it appears, with a fresh balance", async () => {
    await pressClaim();
    expect(screen.getByText(PENDING_LINE)).toBeTruthy();
    expect(screen.queryByText(/out of test TEL/)).toBeNull();
    const before = { reads: reads(), balances: vi.mocked(loadBalances).mock.calls.length };
    await later(5_000);
    expect(reads()).toBe(before.reads + 1);
    faucet = { ...OFFER, claim: CLAIM };
    await later(5_000);
    expect(screen.getByText(`Sent ${AMOUNT}.`)).toBeTruthy();
    expect(screen.queryByText(PENDING_LINE)).toBeNull();
    expect(vi.mocked(loadBalances).mock.calls.length).toBeGreaterThan(before.balances);
    const after = reads();
    await later(60_000);
    expect(reads()).toBe(after);
  });

  it("slows down after about two minutes, keeps checking, and stops once the claim appears", async () => {
    await pressClaim();
    const before = reads();
    await later(120_000);
    expect(reads()).toBe(before + 24);
    expect(screen.getByText(SLOW_LINE)).toBeTruthy();
    await later(29_000);
    expect(reads()).toBe(before + 24);
    await later(1_000);
    expect(reads()).toBe(before + 25);
    await later(300_000);
    expect(reads()).toBe(before + 35);
    faucet = { ...OFFER, claim: CLAIM };
    await later(30_000);
    expect(screen.getByText(`Sent ${AMOUNT}.`)).toBeTruthy();
    await later(120_000);
    expect(reads()).toBe(before + 36);
  });

  describe("in a hidden tab", () => {
    let visibility: DocumentVisibilityState = "visible";
    const turn = (to: DocumentVisibilityState): Promise<void> =>
      act(async () => {
        visibility = to;
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(10);
      });
    beforeEach(() => {
      visibility = "visible";
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    });
    afterEach(() => void delete (document as { visibilityState?: unknown }).visibilityState);

    it.each([
      ["during the first two minutes", 0],
      ["in the slow phase", 125_000],
    ])("asks nothing, and asks at once on return, %s", async (_name, ran) => {
      await pressClaim();
      await later(ran);
      await turn("hidden");
      const before = reads();
      await later(300_000);
      expect(reads()).toBe(before);
      await turn("visible");
      expect(reads()).toBe(before + 1);
    });
  });

  it("says so and stops checking once the server reports that the transfer failed", async () => {
    await pressClaim();
    faucet = { ...OFFER, failed: true };
    await later(5_000);
    expect(screen.getByText("The transfer of test TEL to this wallet failed and will not be tried again.")).toBeTruthy();
    expect(screen.queryByText(PENDING_LINE)).toBeNull();
    expect(claimButton()).toBeNull();
    const after = reads();
    await later(120_000);
    expect(reads()).toBe(after);
  });

  it.each([
    ["succeeds", async () => CLAIM, () => `Sent ${AMOUNT}.`],
    [
      "says that the transfer failed",
      async () => {
        throw new ApiError("FAUCET_CLAIMED" satisfies ApiErrorCode, "The transfer failed.", 409);
      },
      () => "The transfer failed.",
    ],
  ])("stops checking when a second press %s", async (_name, answer, words) => {
    await pressClaim();
    // The server released the row, or has room again: the button is offered in the slow phase.
    faucet = OFFER;
    await later(150_000);
    post = answer;
    fireEvent.click(claimButton()!);
    await settle();
    expect(screen.getByText(words())).toBeTruthy();
    const after = reads();
    await later(120_000);
    expect(reads()).toBe(after);
  });

  it("sends only the same request on a second press", async () => {
    await pressClaim();
    faucet = OFFER;
    const button = claimButton();
    if (button) fireEvent.click(button);
    await settle();
    for (const [path, options] of posts()) expect([path, options]).toEqual(["/api/faucet/claim", { method: "POST" }]);
    expect(screen.getByText(PENDING_LINE)).toBeTruthy();
  });

  it("stops asking when the page is left", async () => {
    await pressClaim();
    cleanup();
    const before = reads();
    await later(60_000);
    expect(reads()).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("still says out for today when the faucet has nothing to send", async () => {
    post = async () => {
      throw new ApiError("FAUCET_UNAVAILABLE" satisfies ApiErrorCode, "empty", 503);
    };
    await show();
    fireEvent.click(claimButton()!);
    await settle();
    expect(screen.getByText("The claim is out of test TEL for today.")).toBeTruthy();
    expect(screen.queryByText(PENDING_LINE)).toBeNull();
  });
});
