// What MetaMask does that the plain test wallet did not: the player changes network or account in the wallet, or refuses a switch.
import { ADIRI_PRESET_ENV, loadTelcoinNetwork, type PublicTableState, type TableServiceConfig } from "@telcoinpoker/shared";
import { expect, test, type Page } from "@playwright/test";
import { generatePrivateKey } from "viem/accounts";
import { roomUnderLimit } from "./limit";
import { WEB_PORT } from "./ports";
import { installWallet, type TestWallet } from "./wallet";

const network = loadTelcoinNetwork(ADIRI_PRESET_ENV);
const ADIRI = `0x${network.chainId.toString(16)}`;
const ETHEREUM = "0x1";
const OTHER_ACCOUNT = "0x00000000000000000000000000000000000000ff";
const REJECTED = { code: 4001, message: "User rejected the request." };
const UNKNOWN_CHAIN = { code: 4902, message: "Unrecognized chain ID" };

const LEDGER = "0x00000000000000000000000000000000000000a1";
const wei = (n: number): string => (BigInt(n) * 10n ** 15n).toString();
const rules: PublicTableState["rules"] = { smallBlind: wei(1), bigBlind: wei(2), minBuyIn: wei(40), maxBuyIn: wei(200), maxSeats: 6, rakeBps: 0, rakeCap: "0", actionSeconds: 45 };
const CONFIG: TableServiceConfig = {
  chainId: network.chainId,
  contracts: { complianceRegistry: "0x00000000000000000000000000000000000000c3", playerVault: "0x00000000000000000000000000000000000000b2", handLedger: LEDGER },
  tables: [{ table: 1, rules }],
  wsUrl: `ws://localhost:${WEB_PORT}/scripted-table`,
  explorerUrl: null,
};
const STATE: PublicTableState = { table: 1, status: "running", haltReason: null, rules, houseBots: 0, seats: [], pending: [], lastResult: null, handsPlayed: 0, hand: null };

/**
 * The harness runs no table service: the settings and the game channel are scripted (as in wallet-sign-in.spec.ts), and so is the
 * chain's public endpoint, which holds the contracts and answers zero to every read, so that nothing reaches Adiri.
 */
async function scriptTable(page: Page): Promise<void> {
  await page.route("**/api/table/config", (route) => route.fulfill({ json: { success: true, data: CONFIG } }));
  await page.route(`${network.rpcUrls[0]}/**`, (route) => {
    const answer = ({ id, method }: { id: number; method: string }) => ({
      jsonrpc: "2.0",
      id,
      result: method === "eth_getCode" ? "0x01" : method === "eth_getBalance" ? "0x0" : `0x${"0".repeat(128)}`,
    });
    const body = route.request().postDataJSON() as { id: number; method: string } | { id: number; method: string }[];
    return route.fulfill({ json: Array.isArray(body) ? body.map(answer) : answer(body) });
  });
  await page.routeWebSocket("**/scripted-table", (ws) => {
    ws.onMessage(() => undefined);
    ws.send(JSON.stringify({ type: "hello", nonce: "ab", chainId: network.chainId, handLedger: LEDGER, authMessage: "x" }));
    ws.send(JSON.stringify({ type: "state", state: STATE }));
  });
}

type Control = { __testWallet: TestWallet };
const setChain = (page: Page, chainId: string) => page.evaluate((id) => (window as unknown as Control).__testWallet.setChain(id), chainId);
const setAccounts = (page: Page, accounts: string[]) => page.evaluate((list) => (window as unknown as Control).__testWallet.setAccounts(list), accounts);
const refuseNext = (page: Page, method: string, error: { code: number; message: string }) =>
  page.evaluate(([m, e]) => (window as unknown as Control).__testWallet.refuseNext(m, e), [method, error] as const);
const requests = (page: Page) => page.evaluate(() => (window as unknown as Control).__testWallet.requests);
const asked = async (page: Page): Promise<string[]> => (await requests(page)).map((r) => r.method);
const chainRequests = async (page: Page): Promise<string[]> => (await asked(page)).filter((m) => m.startsWith("wallet_"));

/** The server takes 10 sign-in requests a minute, and a sign-in is two of them: a refused one is pressed again. */
const SIGN_IN_WAIT_MS = 90_000;

type Session = { key: `0x${string}`; address: string; cookies: Awaited<ReturnType<ReturnType<Page["context"]>["cookies"]>> };
/** The one sign-in of the tests that leave their session alive. */
let kept: Session | null = null;

async function newPlayer(page: Page): Promise<Session> {
  const key = generatePrivateKey();
  const { address } = await installWallet(page, key);
  test.setTimeout(test.info().timeout + SIGN_IN_WAIT_MS);
  await page.goto("/login");
  await expect(async () => {
    await page.getByTestId("login-button").click();
    await page.waitForURL("**/welcome", { timeout: 5_000 });
  }).toPass({ intervals: [15_000], timeout: SIGN_IN_WAIT_MS });
  await page.getByTestId("username-input").fill(`e2e_${Math.random().toString(36).slice(2, 10)}`);
  await expect(page.getByTestId("username-availability")).toContainText("Available");
  await page.getByTestId("country-select").selectOption("NL");
  await page.getByTestId("welcome-submit").click();
  await page.waitForURL((url) => url.pathname === "/");
  return { key, address, cookies: await page.context().cookies() };
}

/** A player with a username, on the lobby. */
async function signedIn(page: Page): Promise<{ address: string }> {
  if (kept === null) return (kept = await newPlayer(page));
  await installWallet(page, kept.key);
  await page.context().addCookies(kept.cookies);
  await page.goto("/");
  return kept;
}

/** The signed-in player on the table page, the wallet on the table's chain. `own`: a session of its own, for a test that ends it. */
async function atTable(page: Page, { own = false } = {}): Promise<{ address: string }> {
  const wallet = own ? await newPlayer(page) : await signedIn(page);
  await scriptTable(page);
  await page.goto("/table/1");
  await expect(page.getByTestId("connection-state")).toHaveAttribute("data-state", /needs-session-key|wrong-network/);
  await setChain(page, ADIRI);
  await expect(page.getByTestId("connection-state")).toHaveAttribute("data-state", "needs-session-key");
  return wallet;
}

const networkStep = (page: Page) => page.getByTestId("step-network");
const addButton = (page: Page) => networkStep(page).getByRole("button", { name: "Add Adiri to my wallet" });

/** A visitor on the lobby, the wallet on another chain. A signed-in player has no steps there: the table offers them the switch. */
async function atLobbyOffChain(page: Page): Promise<void> {
  await installWallet(page);
  await page.goto("/");
  await expect(addButton(page)).toBeVisible();
  await setChain(page, ETHEREUM);
}

test.beforeEach(async ({ request }) => roomUnderLimit(request));

test.describe("the wallet leaves the table's network", () => {
  test("the lobby asks a visitor for it again, and the step is done when the wallet is back", async ({ page }) => {
    await installWallet(page);
    await page.goto("/");
    await expect(addButton(page)).toBeVisible();
    await setChain(page, ADIRI);
    await expect(networkStep(page)).toHaveAttribute("data-state", "done");

    await setChain(page, ETHEREUM);
    await expect(networkStep(page)).toContainText(`Your wallet still needs ${network.chainName}.`);
    await expect(addButton(page)).toBeEnabled();

    await setChain(page, ADIRI);
    await expect(networkStep(page)).toHaveAttribute("data-state", "done");
    expect(await asked(page)).not.toContain("eth_sendTransaction");
    expect(await chainRequests(page)).toEqual([]);
  });

  test("the table says so and offers the switch, and is normal again when the wallet is back", async ({ page }) => {
    await atTable(page);
    const state = page.getByTestId("connection-state");

    await setChain(page, ETHEREUM);
    await expect(state).toHaveAttribute("data-state", "wrong-network");
    await expect(page.getByTestId("switch-network")).toBeVisible();
    await expect(page.getByTestId("table-notice")).toContainText("Your wallet switched to another network.");

    await setChain(page, ADIRI);
    await expect(state).toHaveAttribute("data-state", "needs-session-key");
    await expect(page.getByTestId("switch-network")).toBeHidden();
    expect(await asked(page)).not.toContain("eth_sendTransaction");
    expect(await chainRequests(page)).toEqual([]);

    // The button itself brings the wallet back.
    await setChain(page, ETHEREUM);
    await page.getByTestId("switch-network").click();
    await expect(state).toHaveAttribute("data-state", "needs-session-key");
    expect(await chainRequests(page)).toEqual(["wallet_switchEthereumChain"]);
    expect(await asked(page)).not.toContain("eth_sendTransaction");
  });
});

test.describe("the wallet refuses the switch", () => {
  test("a network it does not know is added with the preset's parameters", async ({ page }) => {
    await atLobbyOffChain(page);
    await refuseNext(page, "wallet_switchEthereumChain", UNKNOWN_CHAIN);
    await addButton(page).click();
    await expect(networkStep(page)).toHaveAttribute("data-state", "done");

    const sent = (await requests(page)).filter((r) => r.method.startsWith("wallet_"));
    expect(sent.map((r) => r.method)).toEqual(["wallet_switchEthereumChain", "wallet_addEthereumChain", "wallet_switchEthereumChain"]);
    expect(sent[1]!.params).toEqual([
      { chainId: ADIRI, chainName: network.chainName, nativeCurrency: network.nativeCurrency, rpcUrls: network.rpcUrls, blockExplorerUrls: network.blockExplorerUrls },
    ]);
  });

  test("the lobby says the player declined, and the button works again", async ({ page }) => {
    await atLobbyOffChain(page);
    await refuseNext(page, "wallet_switchEthereumChain", REJECTED);
    await addButton(page).click();
    await expect(networkStep(page).getByRole("alert")).toHaveText("You declined in your wallet. Adiri was not added.");
    expect(await asked(page)).not.toContain("wallet_addEthereumChain");

    await addButton(page).click();
    await expect(networkStep(page)).toHaveAttribute("data-state", "done");
  });

  test("the table says the player declined, and the button works again", async ({ page }) => {
    await atTable(page);
    await setChain(page, ETHEREUM);
    await refuseNext(page, "wallet_switchEthereumChain", REJECTED);
    await page.getByTestId("switch-network").click();
    await expect(page.getByTestId("table-notice")).toContainText(`You declined switching your wallet to ${network.chainName}. Nothing was sent.`);

    await page.getByTestId("switch-network").click();
    await expect(page.getByTestId("connection-state")).toHaveAttribute("data-state", "needs-session-key");
    expect(await asked(page)).not.toContain("eth_sendTransaction");
  });
});

test.describe("the wallet changes account", () => {
  for (const { name, accounts, notice } of [
    { name: "another account", accounts: [OTHER_ACCOUNT], notice: "Your wallet switched to a different account, so you were signed out." },
    { name: "no account (locked)", accounts: [] as string[], notice: "Your wallet is locked or no longer shares an account with this site, so you were signed out." },
  ]) {
    test(`at the table, ${name} ends the session`, async ({ page }) => {
      await atTable(page, { own: true });
      expect((await page.request.get("/api/me")).status()).toBe(200);
      await setAccounts(page, accounts);
      await expect(page.getByTestId("table-notice")).toContainText(notice);
      await expect(page.getByTestId("connection-state")).toHaveAttribute("data-state", "needs-sign-in");
      await expect.poll(async () => (await page.request.get("/api/me")).status()).toBe(401);
      expect(await asked(page)).not.toContain("eth_sendTransaction");
    });
  }

  /** The lobby's signed-out landing pulls itself up to the header: the notice above it has to stay clear of it and of its art. */
  async function noticeIsClear(page: Page): Promise<void> {
    const notice = page.getByRole("status").filter({ hasText: "signed out" });
    const landing = page.getByTestId("landing");
    await expect(landing).toBeVisible();
    const above = (await notice.boundingBox())!;
    const below = (await landing.boundingBox())!;
    expect(above.y + above.height).toBeLessThanOrEqual(below.y + 0.5);
    expect(
      await notice.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }),
    ).toBe(true);
  }

  for (const path of ["/", "/account", "/leaderboard", "/help"]) {
    test(`on ${path}, another account ends the session`, async ({ page }, testInfo) => {
      // A session of its own: this test ends it.
      await newPlayer(page);
      await page.goto(path);
      await expect(page.getByTestId("header-account")).toBeVisible();
      await setAccounts(page, [OTHER_ACCOUNT]);
      await expect(page.getByTestId("header-sign-in")).toBeVisible();
      await expect.poll(async () => (await page.request.get("/api/me")).status()).toBe(401);
      await expect(page.getByRole("status").filter({ hasText: "signed out" })).toContainText("You were signed out because your wallet switched to another account. Sign in to continue with this one.");
      expect(await asked(page)).not.toContain("eth_sendTransaction");
      if (path !== "/") return;
      await noticeIsClear(page);
      await page.screenshot({ path: testInfo.outputPath("signed-out-notice.png") });
      await page.setViewportSize({ width: 390, height: 844 });
      await noticeIsClear(page);
      await page.screenshot({ path: testInfo.outputPath("signed-out-notice-phone.png") });
    });
  }

  test("after a sign-in at the table and the way back to the lobby, another account ends the session", async ({ page }) => {
    // A player with a username (the table sends one without to /welcome), signed out again.
    await newPlayer(page);
    await page.context().clearCookies();
    test.setTimeout(test.info().timeout + SIGN_IN_WAIT_MS);
    await scriptTable(page);
    await page.goto("/table/1");
    await setChain(page, ADIRI);
    await expect(async () => {
      await page.getByTestId("connect-button").click();
      await expect.poll(async () => (await page.request.get("/api/me")).status(), { timeout: 5_000 }).toBe(200);
    }).toPass({ intervals: [15_000], timeout: SIGN_IN_WAIT_MS });

    // A client-side link: the layout is not rendered again, and the wallet keeps its state.
    await page.getByTestId("back-link").click();
    await page.waitForURL((url) => url.pathname === "/");
    await expect(page.getByTestId("header-sign-in")).toBeHidden();
    await setAccounts(page, [OTHER_ACCOUNT]);
    await expect.poll(async () => (await page.request.get("/api/me")).status()).toBe(401);
  });
});
