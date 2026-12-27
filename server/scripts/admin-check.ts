// Opens the admin preview in the system's Chrome, at a desktop and a phone size, and fails on what a look would catch
// (npm run admin:check -w @telcoinpoker/server). It starts the preview on a free port and stops it again. A new page goes
// into PAGES, a new operator action into ACTIONS. The pages and actions are used with the password; a second run signs in
// with a wallet that holds an admin pass (walletRun).
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "@playwright/test";
import { adminPassAbi } from "@telcoinpoker/shared";
import { encodeFunctionData } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { installWallet } from "./lib/checkWallet";
import { PREVIEW_OTHER, PREVIEW_PASS } from "./lib/passPreview";

const PAGES: readonly string[] = [
  "/admin",
  "/admin/events",
  "/admin/events?kind=tournament",
  "/admin/players",
  "/admin/players?filter=muted&sort=name",
  "/admin/players?filter=claim-failed",
  "/admin/players?q=river",
  "/admin/ecosystem",
  "/admin/chain",
  "/admin/chat",
  "/admin/actions",
  "/admin/admins",
  `/admin/admins/issue?to=0x${"ee".repeat(20)}`,
  `/admin/admins/revoke?holder=${PREVIEW_OTHER}`,
  "/admin/login",
];
/** Players of the preview's data whose profiles are opened as pages too: an ordinary one, a muted, an excluded, one with a failed claim, a house bot. */
const PROFILES: readonly string[] = ["river_rat", "slowroller", "cbet_king", "fold_equity", "bluffmaster"];

/** The profile's address is not known before the preview runs: the player list links to it. */
async function openProfile(page: Page, username: string): Promise<void> {
  await page.goto(`/admin/players?q=${username}`, { waitUntil: "networkidle" });
  await page.getByRole("link", { name: username, exact: true }).click();
  await page.waitForURL(/\/admin\/players\/0x[0-9a-f]{40}/);
}

async function says(page: Page, text: string): Promise<void> {
  await page.getByText(text, { exact: false }).first().waitFor({ state: "visible", timeout: 10_000 });
}

/** Presses a support button on a player's profile and waits for the words that say it was done. */
async function support(page: Page, username: string, button: string, done: string, fill?: (page: Page) => Promise<void>): Promise<void> {
  await openProfile(page, username);
  await fill?.(page);
  await page.getByRole("button", { name: button, exact: true }).click();
  await says(page, done);
}

/** The newest line of the log is this kind of action. */
async function logged(page: Page, kind: string): Promise<void> {
  await page.goto("/admin/actions", { waitUntil: "networkidle" });
  const first = (await page.locator("tbody tr").first().innerText()).replace(/\s+/g, " ");
  if (!first.includes(kind)) throw new Error(`the log's newest line is not ${kind}: ${first.slice(0, 120)}`);
}

/**
 * Each does one operator action on the page it is given and throws when the page does not show its effect. It starts with
 * page.goto("/admin…"). They run once each, at the desktop size, after the pages, in this order, on the same data.
 */
const ACTIONS: readonly ((page: Page) => Promise<void>)[] = [
  async function mute(page) {
    await support(page, "ace_hunter", "Mute for 24 hours", "Muted for 24 hours.");
    await page.getByRole("button", { name: "Unmute", exact: true }).waitFor();
    await logged(page, "chat-mute");
  },
  async function unmute(page) {
    await support(page, "slowroller", "Unmute", "The mute is ended.");
    await page.getByRole("button", { name: "Mute for 24 hours", exact: true }).waitFor();
    await logged(page, "chat-unmute");
  },
  async function removeMessage(page) {
    await page.goto("/admin/chat", { waitUntil: "networkidle" });
    const buttons = page.getByRole("button", { name: /remove/i });
    const before = await buttons.count();
    if (before === 0) throw new Error("the chat page offers no message to remove");
    await buttons.first().click();
    await says(page, "The message is removed.");
    if ((await buttons.count()) !== before - 1) throw new Error("the removed message still has its button");
    await logged(page, "chat-remove");
  },
  async function signOut(page) {
    await support(page, "river_rat", "End sign-ins", "Their web sign-ins are ended.");
    if ((await page.getByRole("button", { name: "End sign-ins", exact: true }).count()) !== 0) throw new Error("the sign-ins are still offered to end");
    await logged(page, "sign-out");
  },
  async function exclude(page) {
    await support(page, "nutflush", "Exclude", "The player is excluded.", (p) => p.getByLabel("Reason").selectOption("staff").then(() => undefined));
    await logged(page, "exclude");
    await support(page, "nutflush", "Clear the exclusion", "The exclusion is cleared.");
  },
  async function clearSelfExclusion(page) {
    await openProfile(page, "cbet_king");
    await page.getByLabel("Username").fill("someone_else");
    await page.getByLabel("Note").fill("asked by email");
    await page.getByRole("button", { name: "Clear the exclusion", exact: true }).click();
    await says(page, "Nothing was done: type the player's username exactly");
    await page.getByLabel("Username").fill("cbet_king");
    await page.getByLabel("Note").fill("asked by email, identity checked");
    await page.getByRole("button", { name: "Clear the exclusion", exact: true }).click();
    await says(page, "The exclusion is cleared.");
    await logged(page, "exclusion-cleared");
  },
  async function claimAgain(page) {
    await support(page, "fold_equity", "Allow a new claim", "The failed claim is removed.");
    if ((await page.getByRole("button", { name: "Allow a new claim", exact: true }).count()) !== 0) throw new Error("the failed claim is still offered to remove");
    await logged(page, "claim-reset");
  },
  async function games(page) {
    await page.goto("/admin/events", { waitUntil: "networkidle" });
    const plan = page.locator(`form[action="/admin/events/plan"]`);
    await plan.getByLabel("Name").fill("Check night");
    await plan.getByRole("button", { name: "In 1 hour", exact: true }).click();
    await says(page, "people already seated may stay");
    await plan.getByRole("button", { name: "Plan the opening", exact: true }).click();
    await says(page, "The game is planned.");
    await logged(page, "game-plan");
    await page.goto("/admin/events", { waitUntil: "networkidle" });
    const card = page.locator("article").filter({ hasText: "Check night" });
    await card.locator("summary").filter({ hasText: "Move" }).click();
    await card.getByRole("button", { name: "Move it", exact: true }).click();
    await says(page, "The game is moved.");
    await card.locator("summary").filter({ hasText: "Call off" }).click();
    await card.getByLabel("Reason").fill("only a check");
    await card.getByRole("button", { name: "Confirm: call it off", exact: true }).click();
    await says(page, "The game is called off.");
    await logged(page, "game-call-off");
  },
  async function csv(page) {
    const response = await page.request.get("/admin/players.csv?filter=all&sort=name");
    const text = await response.text();
    if (response.status() !== 200 || !(response.headers()["content-type"] ?? "").startsWith("text/csv")) throw new Error(`the CSV answered ${response.status()}`);
    if (!text.startsWith("username,address,") || !text.includes("river_rat")) throw new Error("the CSV lacks its header or a player");
  },
];

const PASSWORD = "admin-check-password";
/** Made for this run. The preview is told its address, as the issuer of the made-up pass. */
const HOLDER = privateKeyToAccount(generatePrivateKey());
const SHOTS = process.env.ADMIN_CHECK_SHOTS || undefined;
let shot = 0;
const START_LIMIT_MS = 5 * 60_000;
const MIN_TEXT_PX = 11;
const SHOWN_SMALL = 3;

const SIZES: readonly { name: string; options: BrowserContextOptions }[] = [
  { name: "desktop 1440x900", options: { viewport: { width: 1440, height: 900 } } },
  { name: "phone 390x844", options: { viewport: { width: 390, height: 844 }, hasTouch: true } },
];

/**
 * Runs in the page. It looks at every element that holds text itself and is shown. The text of an SVG is scaled with its
 * drawing, which the font size does not tell, so there the height of its box counts too.
 */
const MEASURE = `(() => {
  const small = [];
  for (const el of document.body.querySelectorAll("*")) {
    const text = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("").trim();
    if (text === "" || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;
    const size = parseFloat(getComputedStyle(el).fontSize);
    const drawn = el instanceof SVGElement && (el.localName === "text" || el.localName === "tspan");
    if (size < ${MIN_TEXT_PX} || (drawn && box.height < ${MIN_TEXT_PX})) small.push("<" + el.localName + "> " + size + "px font, " + box.height.toFixed(1) + "px high: " + text.slice(0, 40));
  }
  return { overflow: document.documentElement.scrollWidth - innerWidth, small };
})()`;

const firstLine = (error: unknown): string => (error instanceof Error ? (error.message.split("\n")[0] ?? "error") : String(error));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => (address !== null && typeof address === "object" ? resolve(address.port) : reject(new Error("no free port"))));
    });
  });
}

function startPreview(port: number): { child: ChildProcess; ready: Promise<void> } {
  const child = spawn(process.execPath, ["--import", "tsx", "scripts/admin-preview.ts"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, ADMIN_PREVIEW_PORT: String(port), ADMIN_PREVIEW_PASSWORD: PASSWORD, ADMIN_PREVIEW_HOLDER: HOLDER.address },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const ready = new Promise<void>((resolve, reject) => {
    let out = "";
    let errors = "";
    const timer = setTimeout(() => reject(new Error("the preview did not get ready in time")), START_LIMIT_MS);
    child.stderr?.on("data", (chunk: Buffer) => void (errors = (errors + chunk.toString()).slice(-2000)));
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      if (!out.includes("admin preview ready")) return;
      clearTimeout(timer);
      resolve();
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`the preview ended with code ${code}: ${errors.trim()}`));
    });
  });
  return { child, ready };
}

/** Notes everything that goes wrong on the page while it is used. */
function watch(page: Page, problems: string[]): void {
  page.on("console", (message) => void (message.type() === "error" && problems.push(`console error: ${message.text()}`)));
  page.on("pageerror", (error) => void problems.push(`page error: ${firstLine(error)}`));
  page.on("requestfailed", (request) => void problems.push(`request failed: ${request.url()} ${request.failure()?.errorText ?? ""}`));
  page.on("response", (response) => {
    const code = response.status();
    // An action answers with a redirect.
    if (code !== 200 && !(code >= 300 && code < 400)) problems.push(`status ${code}: ${response.url()}`);
  });
}

async function withPage(browser: Browser, origin: string, options: BrowserContextOptions, use: (page: Page, problems: string[]) => Promise<void>): Promise<string[]> {
  const problems: string[] = [];
  let context: BrowserContext | undefined;
  try {
    context = await browser.newContext({ ...options, baseURL: origin, httpCredentials: { username: "admin", password: PASSWORD } });
    const page = await context.newPage();
    // The dashboard asks for the password at this address only; the browser then sends it everywhere by itself.
    await page.goto("/admin?password=1");
    watch(page, problems);
    await use(page, problems);
  } catch (error) {
    problems.push(firstLine(error));
  } finally {
    await context?.close();
  }
  return problems;
}

async function checkPage(page: Page, path: string, problems: string[]): Promise<void> {
  const response = await page.goto(path, { waitUntil: "networkidle" });
  if (response?.status() !== 200) problems.push(`the page answered ${response?.status() ?? "nothing"}`);
  if (path !== "/admin/login" && new URL(page.url()).pathname === "/admin/login") problems.push("the password did not get in");
  await measure(page, path, problems);
}

async function measure(page: Page, path: string, problems: string[]): Promise<void> {
  const { overflow, small } = await page.evaluate<{ overflow: number; small: string[] }>(MEASURE);
  if (overflow > 1) problems.push(`scrolls sideways by ${overflow}px`);
  if (small.length > 0) problems.push(`${small.length} texts under ${MIN_TEXT_PX}px, such as ${small.slice(0, SHOWN_SMALL).join(" | ")}`);
  // To look at the pages: ADMIN_CHECK_SHOTS=<folder> saves a picture of each one at each size.
  if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, `${String(++shot).padStart(2, "0")}-${page.viewportSize()?.width ?? 0}-${path.replace(/[^a-z0-9]+/gi, "-").slice(0, 60)}.png`), fullPage: true });
}

/** No password: a wallet signs in, revokes the other holder's pass, and signs out. */
async function walletRun(browser: Browser, origin: string, options: BrowserContextOptions): Promise<string[]> {
  const problems: string[] = [];
  const context = await browser.newContext({ ...options, baseURL: origin });
  try {
    const sent = await installWallet(context, HOLDER);
    const page = await context.newPage();
    watch(page, problems);
    const atLogin = (): Promise<void> => page.waitForURL(`${origin}/admin/login`);

    await page.goto("/admin", { waitUntil: "networkidle" });
    await atLogin();
    await measure(page, "wallet-login", problems);
    await page.getByRole("button", { name: "Sign in with your wallet", exact: true }).click();
    await page.waitForURL(`${origin}/admin`);
    await says(page, "Signed in as");
    await measure(page, "wallet-overview", problems);

    await page.getByRole("link", { name: "Admins", exact: true }).click();
    await says(page, HOLDER.address.toLowerCase());
    await says(page, PREVIEW_OTHER);
    await measure(page, "wallet-admins", problems);

    await page.getByRole("row").filter({ hasText: PREVIEW_OTHER }).getByRole("link", { name: "Revoke", exact: true }).click();
    await page.getByRole("button", { name: "Revoke the pass in your wallet", exact: true }).click();
    await says(page, "Sent. Transaction");
    await measure(page, "wallet-sent", problems);
    const data = encodeFunctionData({ abi: adminPassAbi, functionName: "revoke", args: [PREVIEW_OTHER] });
    const expected = JSON.stringify([{ from: HOLDER.address, to: PREVIEW_PASS, data }]);
    if (JSON.stringify(sent.map(({ from, to, data }) => ({ from, to, data }))) !== expected) problems.push(`the wallet was asked to send ${JSON.stringify(sent)}`);

    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await atLogin();
    await page.goto("/admin", { waitUntil: "networkidle" });
    await atLogin();
  } catch (error) {
    problems.push(firstLine(error));
  } finally {
    await context.close();
  }
  return problems;
}

let found = 0;
function report(what: string, problems: readonly string[]): void {
  found += problems.length;
  process.stdout.write(`${what}: ${problems.length === 0 ? "ok" : `FAIL ${problems.join("; ")}`}\n`);
}

const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const preview = startPreview(port);
const kill = (): void => void preview.child.kill();
process.once("exit", kill);
let browser: Browser | undefined;
try {
  await preview.ready;
  browser = await chromium.launch({ channel: "chrome" });
  for (const path of PAGES) {
    for (const { name, options } of SIZES) {
      report(`${path} ${name}`, await withPage(browser, origin, options, (page, problems) => checkPage(page, path, problems)));
    }
  }
  for (const username of PROFILES) {
    for (const { name, options } of SIZES) {
      report(`profile of ${username} ${name}`, await withPage(browser, origin, options, async (page, problems) => {
        await openProfile(page, username);
        await checkPage(page, new URL(page.url()).pathname, problems);
      }));
    }
  }
  for (const { name, options } of SIZES) report(`wallet run ${name}`, await walletRun(browser, origin, options));
  for (const [i, action] of ACTIONS.entries()) {
    report(`action ${action.name || i + 1}`, await withPage(browser, origin, SIZES[0]?.options ?? {}, (page) => action(page)));
  }
} catch (error) {
  report("admin check", [firstLine(error)]);
} finally {
  await browser?.close();
  kill();
}
process.stdout.write(found === 0 ? "ADMIN CHECK: PASS\n" : `ADMIN CHECK: FAIL (${found} problems)\n`);
process.exitCode = found === 0 ? 0 : 1;
