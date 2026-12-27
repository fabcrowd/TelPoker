import { ADIRI_FAUCET_URL, type FaucetView, type MyAccount } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "../../lib/api";
import { lobbyTable, TEL } from "../../lib/lobby/fixtures";
import { loadBalances, loadTables } from "../../lib/lobby/load";
import { resolveWallet, type Eip1193Provider } from "../../lib/wallet";
import { HelpView } from "./HelpView";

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
const scrolled = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  chainId = "0x7e1";
  faucet = OFFER;
  account = ME.address;
  // jsdom has no scrolling.
  Element.prototype.scrollIntoView = scrolled;
  vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
  vi.mocked(loadTables).mockResolvedValue([lobbyTable(1, 0)]);
  vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: 0n });
  vi.mocked(apiRequest).mockImplementation(async (path) => ({ data: path === "/api/faucet" ? faucet : CLAIM, meta: undefined }) as never);
});
afterEach(() => {
  cleanup();
  window.location.hash = "";
  vi.useRealTimers();
  vi.resetAllMocks();
});

const settle = (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(10)));
async function show(me: MyAccount | null = ME, chain: number | null = 2017): Promise<void> {
  render(<HelpView initialTables={[lobbyTable(1, 0)]} me={me} chainId={chain} />);
  await settle();
}
const check = () => within(screen.getByTestId("setup-check"));
const found = (): string | null => screen.getByTestId("setup-check").getAttribute("data-found");

describe("the setup check", () => {
  it("on a phone without a wallet, offers sign-in from this browser", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile");
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    await show(null);
    expect(check().getByRole("button", { name: "Sign in with your wallet" })).toBeTruthy();
    expect(check().queryByRole("link", { name: "Open this site in MetaMask" })).toBeNull();
    vi.restoreAllMocks();
  });

  it("says to a signed-in phone without a wallet what the card says: no wallet or network task", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148");
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: TEL });
    await show();
    expect(found()).toBe("deposit");
    expect(check().getByText("Wallet").parentElement?.textContent).toBe("Wallet0x000...0d4");
    expect(check().queryByText("Network")).toBeNull();
    expect(check().queryByRole("link", { name: /MetaMask/ })).toBeNull();
    vi.restoreAllMocks();
  });

  it("offers a visitor on a phone installing as the second choice, with no reload", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile");
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    await show(null);
    expect(check().getByRole("link", { name: "Get MetaMask" }).classList.contains("btn-secondary")).toBe(true);
    expect(check().queryByText(/reload/)).toBeNull();
    vi.restoreAllMocks();
  });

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

  it("shows that the switch waits for the wallet, and after 8 seconds points to the app", async () => {
    chainId = "0x1";
    shared.ensure.mockReturnValue(new Promise(() => undefined));
    await show(null);
    fireEvent.click(check().getByRole("button", { name: "Switch to Adiri" }));
    await settle();
    expect(check().getByRole<HTMLButtonElement>("button", { name: "Waiting for your wallet…" }).disabled).toBe(true);
    const silent = "No request on your screen? Open your wallet app and look for it there.";
    expect(check().queryByText(silent)).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(8_000)));
    expect(check().getByText(silent)).toBeTruthy();
  });

  it("claims for an account without chips, and goes on to the cashier", async () => {
    await show();
    expect(found()).toBe("getTel");
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: TEL });
    fireEvent.click(check().getByRole("button", { name: /^Claim / }));
    await settle();
    expect(check().queryByRole("button", { name: /^Claim / })).toBeNull();
    expect(check().getByRole("link", { name: /at table 1$/ }).getAttribute("href")).toBe("/table/1");
  });

  it("names a replacement table by its number and links to its id", async () => {
    const table = lobbyTable(11, 2, { number: 1 });
    vi.mocked(loadTables).mockResolvedValue([table]);
    vi.mocked(loadBalances).mockResolvedValue({ lobby: 0n, wallet: TEL });
    render(<HelpView initialTables={[table]} me={{ ...ME, profile: { ...ME.profile!, username: "zed" } }} chainId={2017} />);
    await settle();
    expect(check().getByRole("link", { name: /at table 1$/ }).getAttribute("href")).toBe("/table/11");
  });

  it("says the claim was sent while the balance is still being read", async () => {
    await show();
    let answer: (value: never) => void = () => undefined;
    vi.mocked(apiRequest).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    vi.mocked(loadBalances).mockReturnValue(new Promise(() => undefined));
    fireEvent.click(check().getByRole("button", { name: /^Claim / }));
    await settle();
    expect(check().getByRole<HTMLButtonElement>("button", { name: "Sending your TEL…" }).disabled).toBe(true);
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
    expect(check().getByText("This account has used its one claim from this site. Telcoin's public Adiri faucet, a separate site, can send you more test TEL.")).toBeTruthy();
    expect(check().getByRole("link", { name: "Open the public Adiri faucet" }).getAttribute("href")).toBe(ADIRI_FAUCET_URL);
  });

  it("shows both balances", async () => {
    vi.mocked(loadTables).mockResolvedValue([lobbyTable(1, 2)]);
    vi.mocked(loadBalances).mockResolvedValue({ lobby: TEL, wallet: 2n * TEL });
    render(<HelpView initialTables={[lobbyTable(1, 2)]} me={ME} chainId={2017} />);
    await settle();
    expect(found()).toBe("seated");
    expect(check().getByText("Lobby balance").parentElement?.textContent).toContain("1");
    expect(check().getByText("In your wallet").parentElement?.textContent).toContain("2");
  });

  it.each([
    ["sits", lobbyTable(1, 2), "You are seated."],
    ["has a seat held", lobbyTable(1, 1, { held: [{ seat: 1, username: "bob" }] }), "A seat is held for you."],
  ])("tells the player who %s just that", async (_name, table, words) => {
    vi.mocked(loadTables).mockResolvedValue([table]);
    render(<HelpView initialTables={[table]} me={ME} chainId={2017} />);
    await settle();
    expect(check().getByText(words)).toBeTruthy();
    expect(check().getByRole("link", { name: "Go to your seat" }).getAttribute("href")).toBe("/table/1");
  });
});

describe("the common questions", () => {
  const all = (): HTMLDetailsElement[] => [...document.querySelectorAll<HTMLDetailsElement>("#questions details")];
  const answer = (question: string): HTMLElement => screen.getByText(question).closest("details") as HTMLElement;

  it("start closed, each with a question, an answer and an id of its own", async () => {
    await show(null);
    expect(all()).toHaveLength(22);
    for (const one of all()) {
      expect(one.open).toBe(false);
      expect(one.querySelector("summary")?.textContent).toMatch(/\?$/);
      expect(one.querySelector("div")?.textContent).toBeTruthy();
      expect(one.id).toMatch(/^q-[a-z-]+$/);
    }
    expect(new Set(all().map((one) => one.id)).size).toBe(22);
  });

  it("send someone who never played to how to play and the practice table, first among the ways around", async () => {
    await show(null);
    const start = answer("I have never played poker. Where do I start?");
    expect(answer("How do I pick a table?").previousElementSibling).toBe(start);
    expect(within(start).getByRole("link", { name: "How to play", hidden: true }).getAttribute("href")).toBe("/learn");
    expect(within(start).getByRole("link", { name: "practice hand", hidden: true }).getAttribute("href")).toBe("/practice");
    const words = (start.querySelector("div")?.textContent ?? "").split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
    expect(words.length).toBeLessThanOrEqual(25);
  });

  it("open all at once, and close all again", async () => {
    await show(null);
    fireEvent.click(screen.getByRole("button", { name: "Open all" }));
    expect(all().every((one) => one.open)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Close all" }));
    expect(all().some((one) => one.open)).toBe(false);
    expect(screen.getByRole("button", { name: "Open all" })).toBeTruthy();
  });

  it("offer Open all again once the reader closes one", async () => {
    await show(null);
    fireEvent.click(screen.getByRole("button", { name: "Open all" }));
    await settle();
    all()[0]!.open = false;
    await settle();
    expect(screen.getByRole("button", { name: "Open all" })).toBeTruthy();
  });

  it("open the answer the address points to, and scroll to it", async () => {
    window.location.hash = "#q-faucet";
    await show(null);
    expect(all().filter((one) => one.open).map((one) => one.id)).toEqual(["q-faucet"]);
    // The hash set above also reaches the page as a hashchange, so it may scroll twice.
    expect(scrolled.mock.contexts.length).toBeGreaterThan(0);
    for (const to of scrolled.mock.contexts) expect(to).toBe(document.getElementById("q-faucet"));
  });

  it("open another answer when the hash changes on the page", async () => {
    await show(null);
    await act(async () => {
      window.location.hash = "#q-bots";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(answer("Am I playing against bots?").hasAttribute("open")).toBe(true);
  });

  it("say that this site sends the chips, with no outside faucet in the steps", async () => {
    await show(null);
    const chips = answer("How do I get chips to play?");
    expect(chips.textContent).toContain("Press the claim button when it appears. This site sends the chips to your wallet, so you need no TEL of your own and no faucet. Each account can claim once, and each network a few times a day.");
    expect(within(chips).queryByRole("link", { name: /faucet/i, hidden: true })).toBeNull();
  });

  it("answer whether a faucet is needed, and name the public one as a second source", async () => {
    await show(null);
    const next = answer("How do I get chips to play?").nextElementSibling;
    const need = answer("Do I need a faucet?");
    expect(next).toBe(need);
    expect(need.querySelector("div")?.textContent).toBe(
      "No. The claim button sends test TEL. Telcoin's public Adiri faucet, a separate site, is a second source when your claim is used or the day's claims are gone.",
    );
    const link = within(need).getByRole("link", { name: "public Adiri faucet", hidden: true });
    expect(link.getAttribute("href")).toBe(ADIRI_FAUCET_URL);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("say that a bot's seat at a full table can be taken, where the page offers it", async () => {
    await show(null);
    expect(answer("Am I playing against bots?").textContent).toContain("Where a full table shows Take this seat on a bot, you can take that seat: the bot leaves when the current hand ends and you join the next one.");
  });

  it("say that a table without the bot label has no house bots", async () => {
    await show(null);
    expect(answer("Am I playing against bots?").textContent).toContain("Tables without that label in the list have no house bots.");
  });

  it("answer whether chips can be added while seated", async () => {
    await show(null);
    const add = answer("Can I add chips while I am seated?");
    expect(answer("What are my wallet, lobby balance and stack?").nextElementSibling).toBe(add);
    expect(add.textContent).toContain("held for 60 seconds");
    expect(add.textContent).toContain("Auto top up");
  });

  it("answer which hand beats which, with the ten hand kinds, before the buttons", async () => {
    await show(null);
    const ranks = answer("Which hand beats which?");
    expect(answer("What do the buttons do on my turn?").previousElementSibling).toBe(ranks);
    expect(within(ranks).getAllByRole("listitem", { hidden: true })).toHaveLength(10);
    expect(within(ranks).queryByTestId("hand-ranks-current")).toBeNull();
    expect(within(ranks).getByTestId("hand-ranks").classList.contains("tp-panel")).toBe(false);
    expect(within(ranks).getByRole("link", { name: "How to play", hidden: true }).getAttribute("href")).toBe("/learn#which-hand-wins");
  });

  it("say how to play with a friend, after how to pick a table", async () => {
    await show(null);
    const friend = answer("How do I play with a friend?");
    expect(answer("How do I pick a table?").nextElementSibling).toBe(friend);
    expect(friend.querySelector("div")?.textContent).toBe(
      "Open a table, press Invite, then Copy link, and send it. Your friend watches at once and picks a seat after the get-started steps.",
    );
  });

  it("say that a sent move shows dimmed at once, and leave how a hand goes on the chain to its own page", async () => {
    await show(null);
    const wait = answer("Why does the table wait after I act?");
    expect(wait.textContent).toContain("dimmed");
    expect(within(wait).getByRole("link", { name: "How it works", hidden: true }).getAttribute("href")).toBe("/about#how-a-hand-works");
  });

  it("link only to parts of the page that exist, and to the table list on the home page", async () => {
    await show(null);
    const inPage = [...document.querySelectorAll<HTMLAnchorElement>('#questions a[href^="#"]')];
    expect(inPage.length).toBeGreaterThan(0);
    for (const link of inPage) expect(document.querySelector(link.getAttribute("href") ?? "")).not.toBeNull();
    expect(within(answer("How do I pick a table?")).getByRole("link", { name: "table list", hidden: true }).getAttribute("href")).toBe("/#tables");
  });

  it("say plainly that the operator can see live cards, and claim no more than v1 does", async () => {
    await show(null);
    const text = document.querySelector("#questions")?.textContent ?? "";
    expect(text).toContain("Yes. The operator can see live cards in v1.");
    expect(text).not.toMatch(/provably|trustless|gasless|instant|cannot see|real money|licen[cs]ed/i);
  });

  it("say what the operator can do to a hand, and link to how a hand is checked", async () => {
    await show(null);
    const cards = answer("Can the operator see my cards?");
    expect(cards.querySelector("div")?.textContent).toBe(
      "Yes. The operator can see live cards in v1. It can drop a hand before it settles and, where it controls a seat (a house bot or any other), choose the deck. Read how a hand is checked.",
    );
    expect(within(cards).getByRole("link", { name: "how a hand is checked", hidden: true }).getAttribute("href")).toBe("/how-a-hand-is-checked");
  });

  it("say that Verify deck checks the board and the shown cards against the revealed seeds", async () => {
    await show(null);
    expect(answer("How do I check a hand?").textContent).toContain("checks the board and the shown cards against the revealed seeds.");
  });

  it("say that open turns are timed out before a stuck hand can be voided", async () => {
    await show(null);
    expect(answer("What if the table stops while I am seated?").textContent).toContain(
      "A stuck hand can be voided after a waiting time, once open turns are timed out. Every chip in it then goes back.",
    );
  });

  it("are not there for another chain, where the testnet words would be wrong", async () => {
    await show(null, 2018);
    expect(document.querySelector("#questions")).toBeNull();
    expect(screen.queryByTestId("setup-check")).toBeNull();
    // The header's Help menu leads here on every network, so the page is never left empty.
    expect(screen.getByText(/written for the Adiri testnet/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "How it works" }).getAttribute("href")).toBe("/about");
  });
});
