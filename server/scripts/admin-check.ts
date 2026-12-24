// Opens the admin preview in the system's Chrome, at a desktop and a phone size, and fails on what a look would catch
// (npm run admin:check -w @telcoinpoker/server). It starts the preview on a free port and stops it again. A new page goes
// into PAGES, a new operator action into ACTIONS.
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "@playwright/test";

const PAGES: readonly string[] = ["/admin"];
/**
 * Each does one operator action on the page it is given and throws when the page does not show its effect. It starts with
 * page.goto("/admin…"). They run once each, at the desktop size, after the pages, in this order, on the same data.
 */
const ACTIONS: readonly ((page: Page) => Promise<void>)[] = [];

const PASSWORD = "admin-check-password";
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
    env: { ...process.env, ADMIN_PREVIEW_PORT: String(port), ADMIN_PREVIEW_PASSWORD: PASSWORD },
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
  const { overflow, small } = await page.evaluate<{ overflow: number; small: string[] }>(MEASURE);
  if (overflow > 1) problems.push(`scrolls sideways by ${overflow}px`);
  if (small.length > 0) problems.push(`${small.length} texts under ${MIN_TEXT_PX}px, such as ${small.slice(0, SHOWN_SMALL).join(" | ")}`);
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
