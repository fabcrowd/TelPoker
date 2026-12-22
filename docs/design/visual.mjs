// Browser proof for the UI/UX design deliverables. Run from the repo root: node docs/design/visual.mjs
// Part 1 opens every artboard at its declared size (pages also at 390 wide) and fails on a page error or horizontal overflow.
// Part 2 plays the prototype in every speed mode at 1440x900 and 390x844 and checks motion, reduced motion, mute and hotkeys.
// Flags: --artboards-only, --proto-only, --hands=N (default 10).
import { chromium } from 'playwright';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, 'canvas', 'project');
const shots = join(here, 'shots');
mkdirSync(shots, { recursive: true });

const args = process.argv.slice(2);
const HANDS = Number((args.find((a) => a.startsWith('--hands=')) || '--hands=10').split('=')[1]);
const runArtboards = !args.includes('--proto-only');
const runProto = !args.includes('--artboards-only');
const SPEEDS = ['off', 'fast', 'normal', 'cinematic'];
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
];
const HAND_TIMEOUT_MS = 20 * 60 * 1000;

const failures = [];
const passes = [];
function check(name, ok, detail = '') {
  if (ok) passes.push(name);
  else failures.push(detail ? `${name}: ${detail}` : name);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `: ${detail}` : ''}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function artboardPass(browser) {
  const canvas = JSON.parse(readFileSync(join(project, 'canvas.json'), 'utf8'));
  for (const [file, entry] of Object.entries(canvas.boards)) {
    const name = file.replace('.dc.html', '');
    const widths = entry.expand === 'fill' ? [entry.w, 390] : [entry.w];
    for (const width of widths) {
      const label = width === entry.w ? name : `${name} at ${width}`;
      const path = join(project, file);
      if (!existsSync(path)) {
        check(`artboard ${label}`, false, 'file is missing');
        continue;
      }
      const page = await browser.newPage({ viewport: { width, height: entry.h }, deviceScaleFactor: 1 });
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(pathToFileURL(path).href);
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.evaluate(() => document.fonts.ready);
      const size = await page.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        docHeight: document.documentElement.scrollHeight,
      }));
      await page.screenshot({ path: join(shots, `${width === entry.w ? name : `${name}-at-${width}`}.png`), fullPage: true });
      const problems = [];
      if (errors.length > 0) problems.push(`page error ${errors[0]}`);
      if (size.overflowX > 1) problems.push(`horizontal overflow ${size.overflowX}px`);
      if (entry.expand !== 'fill' && size.docHeight > entry.h + 1) problems.push(`content is ${size.docHeight}px tall in a ${entry.h}px frame`);
      check(`artboard ${label}`, problems.length === 0, problems.join(', '));
      await page.close();
    }
  }
}

async function openProto(browser, base, viewport, query, contextOptions = {}) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1, ...contextOptions });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror ${e}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console ${msg.text()}`);
  });
  await page.goto(`${base}/?${query}`);
  await page.waitForFunction(() => Boolean(window.__proto), null, { timeout: 15000 });
  return { context, page, errors };
}

async function playMode(browser, base, viewport, speed) {
  const label = `prototype ${viewport.name} ${speed}`;
  const { context, page, errors } = await openProto(browser, base, viewport, `autoplay=1&nostart=1&speed=${speed}`);
  let maxAnimations = 0;
  let sawCardOrChipMove = false;
  let leaveWasOff = false;
  let midShot = false;
  const started = Date.now();
  let hands = 0;
  while (hands < HANDS && Date.now() - started < HAND_TIMEOUT_MS) {
    await page.waitForTimeout(speed === 'off' || speed === 'fast' ? 150 : 400);
    const sample = await page.evaluate(() => ({
      hands: window.__proto.handsPlayed(),
      animations: window.__proto.runningAnimations(),
      leaveOff: (() => { const b = document.getElementById('btn-leave'); return !b || b.disabled || b.hidden || b.getAttribute('aria-disabled') === 'true'; })(),
      moving: document.getAnimations().some((a) => {
        const target = a.effect && a.effect.target;
        return Boolean(target && target.closest && target.closest('.tp-card, .tp-chip, .tp-chipstack, .tp-bet'));
      }),
    }));
    hands = sample.hands;
    maxAnimations = Math.max(maxAnimations, sample.animations);
    if (sample.moving) sawCardOrChipMove = true;
    if (sample.leaveOff) leaveWasOff = true;
    if (!midShot && hands >= 2 && sample.animations > 0) {
      await page.screenshot({ path: join(shots, `proto-${viewport.name}-${speed}.png`) });
      midShot = true;
    }
  }
  if (!midShot) await page.screenshot({ path: join(shots, `proto-${viewport.name}-${speed}.png`) });
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const seconds = Math.round((Date.now() - started) / 1000);
  const problems = [];
  if (hands < HANDS) problems.push(`only ${hands} of ${HANDS} hands in ${seconds}s`);
  if (errors.length > 0) problems.push(`${errors.length} errors, first: ${errors[0]}`);
  if (overflowX > 1) problems.push(`horizontal overflow ${overflowX}px`);
  if (leaveWasOff) problems.push('Leave table was disabled or hidden during play');
  if (speed === 'off' && maxAnimations > 0) problems.push(`${maxAnimations} animations ran in off mode`);
  if ((speed === 'normal' || speed === 'cinematic') && maxAnimations === 0) problems.push('no animation was ever running');
  if ((speed === 'normal' || speed === 'cinematic') && !sawCardOrChipMove) problems.push('no card or chip was ever seen moving');
  check(`${label}: ${hands} hands in ${seconds}s, peak ${maxAnimations} animations`, problems.length === 0, problems.join(', '));
  await context.close();
}

async function reducedMotionCheck(browser, base, viewport) {
  const { context, page, errors } = await openProto(browser, base, viewport, 'autoplay=1&nostart=1', { reducedMotion: 'reduce' });
  const speed = await page.evaluate(() => window.__proto.speed());
  let maxAnimations = 0;
  const started = Date.now();
  let hands = 0;
  while (hands < 3 && Date.now() - started < 5 * 60 * 1000) {
    await page.waitForTimeout(120);
    const sample = await page.evaluate(() => ({ hands: window.__proto.handsPlayed(), animations: document.getAnimations().length }));
    hands = sample.hands;
    maxAnimations = Math.max(maxAnimations, sample.animations);
  }
  check(`reduced motion on ${viewport.name}: starts in "${speed}", ${hands} hands, peak ${maxAnimations} animations`, speed === 'off' && hands >= 3 && maxAnimations === 0 && errors.length === 0, errors[0] || '');
  await context.close();
}

async function muteAndHotkeys(browser, base, viewport) {
  const { context, page, errors } = await openProto(browser, base, viewport, 'nostart=1&speed=fast');
  const before = await page.evaluate(() => window.__proto.isMuted());
  await page.keyboard.press('m');
  const after = await page.evaluate(() => window.__proto.isMuted());
  await page.keyboard.press('m');
  const again = await page.evaluate(() => window.__proto.isMuted());
  check(`mute hotkey toggles on ${viewport.name}`, before !== after && again === before, `${before} -> ${after} -> ${again}`);
  const started = Date.now();
  let hands = 0;
  while (hands < 2 && Date.now() - started < 4 * 60 * 1000) {
    await page.keyboard.press('c');
    await page.waitForTimeout(250);
    hands = await page.evaluate(() => window.__proto.handsPlayed());
  }
  await page.screenshot({ path: join(shots, `proto-${viewport.name}-hotkeys.png`) });
  check(`hotkeys play hands on ${viewport.name} (C only, autoplay off): ${hands} hands`, hands >= 2 && errors.length === 0, errors[0] || `only ${hands} hands`);
  await context.close();
}

const toNumber = (text) => Number(String(text).replace(/,/g, ''));

async function sidePotCheck(browser, base, viewport) {
  const { context, page, errors } = await openProto(browser, base, viewport, 'scenario=sidepot&autoplay=1&nostart=1&speed=fast');
  const started = Date.now();
  let seen = null;
  let mismatch = '';
  while (Date.now() - started < 90 * 1000) {
    const sample = await page.evaluate(() => ({ pots: window.__proto.pots(), total: window.__proto.state().pot, hands: window.__proto.handsPlayed() }));
    if (sample.pots.length >= 2) {
      seen = sample;
      const sum = sample.pots.reduce((acc, pot) => acc + toNumber(pot.amount), 0);
      if (Math.abs(sum - toNumber(sample.total)) > 0.005) mismatch = `pots sum to ${sum} but the total reads ${sample.total}`;
      await page.screenshot({ path: join(shots, `proto-${viewport.name}-sidepot.png`) });
      break;
    }
    if (sample.hands >= 1) break;
    await page.waitForTimeout(120);
  }
  const labels = seen ? seen.pots.map((pot) => pot.label).join(', ') : 'none';
  const ok = Boolean(seen) && /^Main/.test(seen.pots[0].label) && /^Side/.test(seen.pots[1].label) && !mismatch && errors.length === 0;
  check(`side pots on ${viewport.name}: ${labels}`, ok, mismatch || errors[0] || 'no hand showed two pots');
  await context.close();
}

async function moreHotkeys(browser, base, viewport) {
  const { context, page, errors } = await openProto(browser, base, viewport, 'nostart=1&speed=fast');
  const hero = 'river_fox';
  const heroTurn = () => page.waitForFunction((name) => window.__proto.state().turn === name, hero, { timeout: 120 * 1000 });
  const problems = [];
  await heroTurn();
  await page.waitForTimeout(400);
  // A hotkey must not fire while a text field has focus.
  await page.focus('#amt');
  await page.keyboard.press('f');
  await page.waitForTimeout(500);
  if ((await page.evaluate(() => window.__proto.state().turn)) !== hero) problems.push('F fired while the amount field had focus');
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  // B switches TEL and big blinds, and back.
  const bbOn = () => page.evaluate(() => document.getElementById('opt-bb').classList.contains('on') || document.getElementById('opt-bb').checked === true || Boolean(document.querySelector('#opt-bb input:checked')));
  const bb0 = await bbOn();
  await page.keyboard.press('b');
  const bb1 = await bbOn();
  await page.keyboard.press('b');
  const bb2 = await bbOn();
  if (bb0 === bb1 || bb2 !== bb0) problems.push(`B did not toggle big blinds (${bb0} -> ${bb1} -> ${bb2})`);
  // F folds; when a check is free it asks first and a second F confirms.
  await page.keyboard.press('f');
  await page.waitForTimeout(350);
  if ((await page.evaluate(() => window.__proto.state().turn)) === hero) await page.keyboard.press('f');
  const folded = await page.waitForFunction((name) => window.__proto.state().turn !== name, hero, { timeout: 8000 }).then(() => true, () => false);
  if (!folded) problems.push('F did not fold');
  // R focuses the raise amount and Enter raises.
  // A raise is not always legal (facing an all-in), so try up to six turns and call through the others.
  let focused = '';
  for (let attempt = 0; attempt < 6 && focused !== 'amt'; attempt += 1) {
    await heroTurn();
    await page.waitForTimeout(400);
    await page.keyboard.press('r');
    focused = await page.evaluate(() => (document.activeElement && document.activeElement.id) || '');
    if (focused !== 'amt') {
      await page.keyboard.press('c');
      await page.waitForFunction((name) => window.__proto.state().turn !== name, hero, { timeout: 8000 }).catch(() => {});
    }
  }
  if (focused !== 'amt') {
    problems.push(`R focused "${focused}" instead of the amount field`);
  } else {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(350);
    if ((await page.evaluate(() => window.__proto.state().turn)) === hero) await page.keyboard.press('Enter');
    const raised = await page.waitForFunction((name) => window.__proto.state().turn !== name, hero, { timeout: 8000 }).then(() => true, () => false);
    if (!raised) problems.push('R then Enter did not act');
  }
  if (errors.length > 0) problems.push(errors[0]);
  check(`hotkeys F, B, R and Enter, and no hotkey in a text field, on ${viewport.name}`, problems.length === 0, problems.join('; '));
  await context.close();
}

async function prototypePass(browser) {
  const port = await freePort();
  const server = spawn(process.execPath, [join(here, 'serve.mjs'), String(port)], { stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  try {
    await new Promise((resolve) => setTimeout(resolve, 800));
    const jobs = [];
    for (const viewport of VIEWPORTS) {
      for (const speed of SPEEDS) jobs.push(playMode(browser, base, viewport, speed));
      jobs.push(reducedMotionCheck(browser, base, viewport));
      jobs.push(muteAndHotkeys(browser, base, viewport));
      jobs.push(sidePotCheck(browser, base, viewport));
      jobs.push(moreHotkeys(browser, base, viewport));
    }
    const results = await Promise.allSettled(jobs);
    results.filter((r) => r.status === 'rejected').forEach((r) => check('prototype job', false, String(r.reason).slice(0, 300)));
  } finally {
    server.kill();
  }
}

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
try {
  if (runArtboards) await artboardPass(browser);
  if (runProto) await prototypePass(browser);
} finally {
  await browser.close();
}
console.log(failures.length === 0 ? `VISUAL CHECK PASS (${passes.length} checks)` : `VISUAL CHECK FAIL (${failures.length} of ${passes.length + failures.length})`);
process.exit(failures.length === 0 ? 0 : 1);
