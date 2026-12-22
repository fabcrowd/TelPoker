// Smoke test for the table prototype. Run from the repo root: node docs/design/prototype/smoke.mjs
// Starts serve.mjs on a free port, plays 5 hands on desktop and phone sizes with autoplay, checks hooks,
// fails on any console or page error, and saves screenshots to docs/design/shots/.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const designDir = join(here, '..');
const shotsDir = join(designDir, 'shots');
const HANDS = 5;
const HAND_TIMEOUT_MS = 300000;
const failures = [];
const fail = (msg) => { failures.push(msg); console.log('FAIL: ' + msg); };

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

function startServer(port) {
  const child = spawn(process.execPath, [join(designDir, 'serve.mjs'), String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.stdout.on('data', (d) => { if (String(d).includes('Serving')) resolve(child); });
    setTimeout(() => reject(new Error('serve.mjs did not start')), 10000);
  });
}

async function newPage(browser, viewport, errors) {
  const context = await browser.newContext({ viewport });
  // The font is the only network call. Answer it locally so the run needs no internet.
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  return page;
}

const proto = (page, expr) => page.evaluate(`window.__proto.${expr}`);

async function waitFor(page, predicateSource, timeout, label) {
  try {
    await page.waitForFunction(predicateSource, null, { timeout, polling: 100 });
    return true;
  } catch {
    fail(`timed out waiting for ${label}`);
    return false;
  }
}

async function autoplayRun(browser, base, name, viewport) {
  const errors = [];
  const page = await newPage(browser, viewport, errors);
  await page.goto(`${base}/?autoplay=1&speed=fast&nostart=1`);
  if ((await proto(page, 'speed()')) !== 'fast') fail(`${name}: speed() is not fast`);

  const midOk = await waitFor(page, `(() => { const s = window.__proto.state(); return ['flop','turn','river'].includes(s.street) && document.querySelectorAll('.tp-bet').length > 0; })()`, HAND_TIMEOUT_MS, `${name} a mid-hand street with bets`);
  if (midOk) {
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(shotsDir, `proto-${name}-midhand.png`) });
  }
  const showOk = await waitFor(page, `document.querySelectorAll('.tp-card.win').length > 0`, HAND_TIMEOUT_MS, `${name} a showdown`);
  if (showOk) {
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(shotsDir, `proto-${name}-showdown.png`) });
  }
  await waitFor(page, `window.__proto.handsPlayed() >= ${HANDS}`, HAND_TIMEOUT_MS, `${name} ${HANDS} finished hands`);
  await page.evaluate(() => { if (document.getElementById('receipt').hidden) document.getElementById('btn-receipts').click(); });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shotsDir, `proto-${name}-receipt.png`) });

  // Hotkey M toggles mute and the hook reflects it before audio exists.
  const muted0 = await proto(page, 'isMuted()');
  await page.keyboard.press('m');
  if ((await proto(page, 'isMuted()')) === muted0) fail(`${name}: M did not toggle mute`);
  await page.keyboard.press('m');

  // Motion contract: animations run in normal mode and stay empty in off mode.
  await proto(page, "setSpeed('normal')");
  let seen = 0;
  for (let i = 0; i < 60 && seen === 0; i++) { seen = await proto(page, 'runningAnimations()'); await page.waitForTimeout(100); }
  if (seen === 0) fail(`${name}: no animation ran in normal mode`);
  await proto(page, "setSpeed('off')");
  await page.waitForTimeout(2500);
  let worst = 0;
  for (let i = 0; i < 40; i++) { worst = Math.max(worst, await proto(page, 'runningAnimations()')); await page.waitForTimeout(100); }
  if (worst !== 0) fail(`${name}: ${worst} animations running in off mode`);

  const overflow = await page.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth');
  if (overflow) fail(`${name}: horizontal scroll`);
  if (!(await page.$('[data-exit="enabled"]'))) fail(`${name}: no data-exit="enabled" control`);
  const played = await proto(page, 'handsPlayed()');
  console.log(`${name}: ${played} hands played, state ${JSON.stringify(await proto(page, 'state()'))}`);
  for (const e of errors) fail(`${name}: ${e}`);
  await page.context().close();
}

// With autoplay off the viewer must be able to finish a hand with the C hotkey alone.
async function manualRun(browser, base) {
  const errors = [];
  const page = await newPage(browser, { width: 1440, height: 900 }, errors);
  await page.goto(`${base}/?speed=fast&nostart=1`);
  const deadline = Date.now() + HAND_TIMEOUT_MS;
  let presses = 0;
  while (Date.now() < deadline && (await proto(page, 'handsPlayed()')) < 1) {
    if ((await proto(page, 'state().turn')) === 'river_fox') {
      await page.waitForTimeout(250);
      await page.keyboard.press('c');
      await page.waitForTimeout(80);
      if ((await proto(page, 'state().turn')) === 'river_fox') await page.keyboard.press('c');
      presses += 1;
    }
    await page.waitForTimeout(150);
  }
  if ((await proto(page, 'handsPlayed()')) < 1) fail('manual: hand did not finish with the C hotkey');
  console.log(`manual: finished a hand with ${presses} C presses`);
  for (const e of errors) fail(`manual: ${e}`);
  await page.context().close();
}

const port = await freePort();
const server = await startServer(port);
let browser;
try {
  browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
  const base = `http://localhost:${port}`;
  await autoplayRun(browser, base, 'desktop', { width: 1440, height: 900 });
  await autoplayRun(browser, base, 'phone', { width: 390, height: 844 });
  await manualRun(browser, base);
} catch (err) {
  fail('exception: ' + (err && err.stack ? err.stack : err));
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(failures.length ? `SMOKE FAIL (${failures.length} problems)` : 'SMOKE PASS');
process.exit(failures.length ? 1 : 0);
