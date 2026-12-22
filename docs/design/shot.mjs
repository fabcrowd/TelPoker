// Render one or more artboards to PNG for a quick look.
// Usage: node docs/design/shot.mjs Main Lobby Lobby@390
// "Name@W" renders the artboard at W pixels wide (to check a fluid page at phone width).
// Artboards render without the canvas runtime, so only static markup shows faithfully.
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, 'canvas', 'project');
const out = join(here, 'shots');
mkdirSync(out, { recursive: true });

const targets = process.argv.slice(2);
if (targets.length === 0) {
  console.error('Name at least one artboard, without .dc.html');
  process.exit(1);
}

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
let failed = false;
for (const target of targets) {
  const [name, widthOverride] = target.split('@');
  const file = join(project, `${name}.dc.html`);
  const src = readFileSync(file, 'utf8');
  const m = src.match(/"\$preview"\s*:\s*\{\s*"width"\s*:\s*(\d+)\s*,\s*"height"\s*:\s*(\d+)/);
  const width = widthOverride ? Number(widthOverride) : m ? Number(m[1]) : 1440;
  const height = m ? Number(m[2]) : 900;
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(pathToFileURL(file).href);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  const size = await page.evaluate(() => ({
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
    docHeight: document.documentElement.scrollHeight,
  }));
  await page.screenshot({ path: join(out, `${target.replace('@', '-at-')}.png`), fullPage: true });
  console.log(`${target}: ${width}x${height} docHeight=${size.docHeight} overflowX=${size.overflowX} errors=${errors.length}`);
  if (errors.length > 0 || size.overflowX > 1) failed = true;
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
