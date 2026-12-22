// Static proof for the UI/UX design deliverables. Run from the repo root: node docs/design/check.mjs
// It reads the spec, the canvas source and the prototype, and runs the engine self-test.
// The browser pass lives in visual.mjs.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const specPath = join(root, 'docs', 'UI-DESIGN.md');
const projectDir = join(here, 'canvas', 'project');
const protoDir = join(here, 'prototype');

const failures = [];
const passes = [];
function check(name, ok, detail = '') {
  if (ok) passes.push(name);
  else failures.push(detail ? `${name}: ${detail}` : name);
}
const read = (p) => readFileSync(p, 'utf8');

const STATUSES = ['v1', 'v1 client-only', 'later', 'needs contract change'];
const FLOOR = {
  'rabbit hunt': /rabbit hunt/i,
  'run it twice': /run it twice/i,
  straddle: /straddle/i,
  'bomb pot': /bomb pot/i,
  'all-in insurance': /insurance/i,
  'hand replayer': /replayer/i,
  'hand-history export': /export/i,
  'notes and color tags': /notes?\b.*(colou?r|tag)/i,
  'multi-tabling': /multi-?tabl/i,
  'sit out all tables': /sit out all tables/i,
  'four-color deck': /four-colou?r deck/i,
  'card size': /card size/i,
  'bet presets': /bet presets/i,
  hotkeys: /hotkeys/i,
  'pre-action buttons': /pre-action/i,
  'time bank': /time bank/i,
  'auto-muck': /auto-?muck/i,
  'auto top-up': /auto top-up/i,
  waitlist: /waitlist/i,
  'built-in HUD': /HUD/,
  'chat and emotes': /chat|emote/i,
  'fast-fold': /fast-?fold/i,
  rakeback: /rakeback/i,
  leaderboards: /leaderboard/i,
  'table themes': /theme/i,
  'animation speed': /animation speed/i,
};
const BANNED = [
  /provably fair/i,
  /verifiably fair/i,
  /trustless/i,
  /cheat-?proof/i,
  /unhackable/i,
  /gasless/i,
  /free transactions/i,
  /instant finality/i,
  /(operator|house|dealer|we|nobody|no one)\s+(cannot|can't|can not|never)\s+see\s+(your|the|live|any|hole)?\s*cards/i,
  /cards?\s+(are|is|stay|stays)\s+hidden from the (operator|house)/i,
];
const TRUST_SENTENCES = [
  'The operator can see live cards in v1.',
  'Every card becomes public after the hand settles.',
  'We never sell TEL.',
  'The session key moves TEL only between your lobby balance and tables.',
];
const FILLER = [/lorem ipsum/i, /body text goes here/i, /a line of text/i, /\bTODO\b/, /\bFIXME\b/, /placeholder text/i];
const EXIT_STATE = /self-exclu|blocked region|new hands are paused|room paused|catching up with the chain|limit reached|verification tier|force exit/i;
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;

function tableRows(markdown, headingPattern) {
  const start = markdown.search(headingPattern);
  if (start < 0) return [];
  const rest = markdown.slice(start);
  const next = rest.slice(3).search(/\n## /);
  const section = next < 0 ? rest : rest.slice(0, next + 3);
  return section
    .split('\n')
    .filter((line) => line.startsWith('|') && !/^\|\s*-/.test(line))
    .slice(1)
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
}

// 1. Spec and feature matrix
check('spec exists', existsSync(specPath));
const spec = existsSync(specPath) ? read(specPath) : '';
const matrix = tableRows(spec, /^## 12\. /m);
check('feature matrix has at least 40 rows', matrix.length >= 40, `found ${matrix.length}`);
const badStatus = matrix.filter((row) => !STATUSES.includes(row[2]));
check('every matrix row has one of the four statuses', badStatus.length === 0, badStatus.map((r) => r[0]).join('; '));
const noSource = matrix.filter((row) => !row[4] || row[4] === '-');
check('every matrix row names a research source', noSource.length === 0, noSource.map((r) => r[0]).join('; '));
const noCall = matrix.filter((row) => row[2] === 'needs contract change' && (!row[3] || /^none\b/i.test(row[3])));
check('every "needs contract change" row names the contract call', noCall.length === 0, noCall.map((r) => r[0]).join('; '));
const planText = read(join(root, 'docs', 'PLAN.md'));
const unknownCalls = matrix
  .filter((row) => row[2] !== 'v1 client-only' && row[3] && !/^none\b/i.test(row[3]))
  .flatMap((row) => (row[3].match(/`[A-Za-z]+\.[A-Za-z]+`/g) || []).map((call) => [row[0], call.replace(/`/g, '')]))
  .filter(([, call]) => !planText.includes(call.split('.')[1]))
  .map(([feature, call]) => `${feature}: ${call}`);
check('contract calls named in the matrix exist in PLAN.md', unknownCalls.length === 0, unknownCalls.join('; '));
const featureText = matrix.map((row) => row[0]).join('\n');
const missingFloor = Object.entries(FLOOR).filter(([, pattern]) => !pattern.test(featureText)).map(([name]) => name);
check('feature floor list is covered', missingFloor.length === 0, `missing: ${missingFloor.join(', ')}`);
const missingTrust = TRUST_SENTENCES.filter((sentence) => !spec.includes(sentence));
check('spec holds the four trust sentences', missingTrust.length === 0, missingTrust.join(' | '));

// 2. Artboards
const inventory = tableRows(spec, /^## 4\. /m).map((row) => ({
  id: row[0],
  file: (row[1].match(/`([^`]+\.dc\.html)`/) || [])[1],
  size: row[2],
}));
check('inventory lists at least 20 artboards', inventory.length >= 20, `found ${inventory.length}`);
const canvasPath = join(projectDir, 'canvas.json');
const canvas = existsSync(canvasPath) ? JSON.parse(read(canvasPath)) : { boards: {}, order: [] };
const artboardText = {};
for (const board of inventory) {
  const label = `artboard ${board.file}`;
  const path = join(projectDir, board.file || 'missing');
  if (!board.file || !existsSync(path)) {
    check(label, false, 'file is missing');
    continue;
  }
  const src = read(path);
  artboardText[board.file] = src;
  const problems = [];
  if (!canvas.boards[board.file]) problems.push('not in canvas.json boards');
  if (!canvas.order.includes(board.file)) problems.push('not in canvas.json order');
  if (!src.includes('<script src="./support.js"></script>')) problems.push('support.js line');
  if (!src.includes('<x-dc>') || !src.includes('</x-dc>')) problems.push('x-dc wrapper');
  if (!src.includes('<helmet>')) problems.push('helmet');
  if (!/<script type="text\/x-dc" data-dc-script/.test(src)) problems.push('dc script tag');
  if (!src.includes('class Component extends DCLogic')) problems.push('Component class');
  if (!src.includes(`data-screen="${board.id}"`)) problems.push(`data-screen="${board.id}"`);
  const body = src.slice(src.indexOf('<x-dc>'), src.indexOf('</x-dc>'));
  const lines = body.split('\n').filter((line) => line.trim().length > 0).length;
  if (lines < 40) problems.push(`only ${lines} lines of markup`);
  const filler = FILLER.filter((pattern) => pattern.test(body));
  if (filler.length > 0) problems.push(`filler text ${filler.join(' ')}`);
  if (EMOJI.test(body)) problems.push('emoji');
  if (/<iframe|<object|<embed|src="data:|url\(data:/i.test(body)) problems.push('iframe, embed or data URI');
  const size = board.size.match(/(\d+)×(\d+)/);
  const preview = src.match(/"\$preview"\s*:\s*\{\s*"width"\s*:\s*(\d+)/);
  if (size && preview && size[1] !== preview[1]) problems.push(`width ${preview[1]} differs from the inventory ${size[1]}`);
  if (EXIT_STATE.test(body)) {
    const exits = body.match(/<[^>]*data-exit="enabled"[^>]*>/g) || [];
    if (exits.length === 0) problems.push('shows a money-in-off state without data-exit="enabled"');
    const disabledExit = exits.filter((tag) => /is-off|\sdisabled|aria-disabled="true"/.test(tag));
    if (disabledExit.length > 0) problems.push('an exit control is drawn disabled');
  }
  const visible = body.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  if (!/sample data/i.test(visible)) problems.push('no visible "Sample data" label');
  if (/clock (is |stays )?(paused|frozen)|frozen for everyone/i.test(visible)) problems.push('claims the on-chain clock is paused or frozen');
  if (/spend cap/i.test(visible)) problems.push('shows a session-key spend cap that PLAN does not have');
  if (/\b\d+(\.\d+)? ?% (rake|capped)|rake (of |is )?\d+(\.\d+)? ?%/i.test(visible)) problems.push('states a rake rate as a number');
  if (/ON-RAMP PARTNER/.test(visible)) {
    if (!visible.includes('We never sell TEL')) problems.push('Buy TEL block without "We never sell TEL"');
    if (!/not yet confirmed/i.test(visible)) problems.push('Buy TEL block does not say delivery on Telcoin Network is not yet confirmed');
  }
  if (/hand voided|was voided/i.test(visible) && /<(button|a)[^>]*>\s*Claim\b/i.test(body)) problems.push('voided hand shows a Claim step (voidHand pays in the same transaction)');
  if (/self-exclu/i.test(visible) && /cash out to lobby balance/i.test(visible) && board.id === 'blocked') {
    const panel = body.split(/Self-excluded/)[1] || '';
    const end = panel.search(/Room paused/);
    if (/cash out to lobby balance/i.test(end < 0 ? panel : panel.slice(0, end))) problems.push('self-excluded panel sends a stack to the lobby balance (PLAN sends it to the wallet)');
  }
  check(label, problems.length === 0, problems.join(', '));
}
const ids = inventory.map((board) => board.id);
check('table has desktop and phone artboards', ids.includes('table-turn') && ids.includes('table-phone'));
check('lobby has desktop and phone artboards', ids.includes('lobby-desktop') && ids.includes('lobby-phone'));
const unlisted = Object.keys(canvas.boards).filter((file) => !existsSync(join(projectDir, file)));
check('every canvas.json board has its file', unlisted.length === 0, unlisted.join(', '));

// 3. Honesty lint
const protoFiles = existsSync(protoDir)
  ? readdirSync(protoDir).filter((name) => /\.(html|mjs|css)$/.test(name) && name !== 'engine.test.mjs')
  : [];
const lintTargets = [
  ['docs/UI-DESIGN.md', spec],
  ...Object.entries(artboardText).map(([name, text]) => [`canvas/${name}`, text]),
  ...protoFiles.map((name) => [`prototype/${name}`, read(join(protoDir, name))]),
];
const lintHits = [];
for (const [name, text] of lintTargets) {
  text.split('\n').forEach((line, index) => {
    if (line.includes('allow-claim')) return;
    for (const pattern of BANNED) {
      if (pattern.test(line)) lintHits.push(`${name}:${index + 1} ${pattern}`);
    }
  });
}
for (const [name, text] of lintTargets) {
  const joined = text.split('\n').filter((line) => !line.includes('allow-claim')).join(' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const pattern of BANNED) {
    if (pattern.test(joined) && !lintHits.some((hit) => hit.startsWith(name + ':'))) lintHits.push(`${name}:multi-line ${pattern}`);
  }
}
check('honesty lint finds no banned claim', lintHits.length === 0, lintHits.slice(0, 8).join(' | '));

// 4. Prototype files and engine self-test
for (const name of ['index.html', 'app.mjs', 'engine.mjs', 'engine.test.mjs']) {
  check(`prototype/${name} exists`, existsSync(join(protoDir, name)));
}
const engineSrc = existsSync(join(protoDir, 'engine.mjs')) ? read(join(protoDir, 'engine.mjs')) : '';
check('engine keeps TEL as bigint wei', /export const TEL = 10n \*\* 18n/.test(engineSrc));
const selfTest = spawnSync(process.execPath, [join(protoDir, 'engine.test.mjs')], { encoding: 'utf8' });
check('engine self-test passes', selfTest.status === 0 && /ENGINE SELF-TEST PASS/.test(selfTest.stdout), (selfTest.stdout || '').trim().split('\n').slice(-2).join(' / '));

const engine = await import(pathToFileURL(join(protoDir, 'engine.mjs')).href);
const turnOdds = engine.equity({ a: ['Ah', 'Qh'], b: ['Kd', 'Ks'] }, ['As', '9h', '4c', '7h']);
const showdownText = (artboardText['TableShowdown.dc.html'] || '').replace(/<[^>]+>/g, ' ');
const wantA = `${Math.round(turnOdds.a)}%`;
const wantB = `${Math.round(turnOdds.b)}%`;
check('all-in artboard shows the engine\'s win chances', showdownText.includes(wantA) && showdownText.includes(wantB) && !/\b(80|20|78|22)%/.test(showdownText), `engine says ${wantA} and ${wantB}`);

// 4b. Checks added after the second cold review: things no script guarded before.
const visibleText = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const protoSources = protoFiles.map((name) => [name, read(join(protoDir, name))]);
const boardSources = Object.entries(artboardText);

const protoEmoji = protoSources.filter(([, text]) => EMOJI.test(text)).map(([name]) => name);
check('prototype has no emoji', protoEmoji.length === 0, protoEmoji.join(', '));

const protoIndex = existsSync(join(protoDir, 'index.html')) ? visibleText(read(join(protoDir, 'index.html'))) : '';
check('prototype says on screen that it uses play chips and simulated data', /Prototype\. Play chips\./.test(protoIndex) && /simulated/i.test(protoIndex));

const LIBRARY = /\b(gsap|greensock|spine|pixi|phaser|lottie)\b|<script[^>]+src="https?:/i;
const libraryHits = [...protoSources, ...boardSources].filter(([, text]) => LIBRARY.test(text)).map(([name]) => name);
check('no animation or game library, and no remote script, in the prototype or the artboards', libraryHits.length === 0, libraryHits.join(', '));

const audioFiles = protoSources.filter(([, text]) => /\.(mp3|ogg|wav|m4a|aac)\b|new Audio\(|<audio\b|decodeAudioData|fetch\(/i.test(text)).map(([name]) => name);
check('prototype sounds are synthesized (no audio file, audio element, decoded sample or fetch)', audioFiles.length === 0, audioFiles.join(', '));

const protoIndexSrc = existsSync(join(protoDir, 'index.html')) ? read(join(protoDir, 'index.html')) : '';
const leaveTag = (protoIndexSrc.match(/<button[^>]*id="btn-leave"[^>]*>/) || [''])[0];
// The button is referenced once in code, for its click listener, and never in CSS. Any second reference
// (a variable that could disable it, a style rule that could hide it) fails here and has to be looked at.
const leaveRefs = protoSources.flatMap(([name, text]) => (name === 'index.html' ? [] : text.split('\n').filter((line) => line.includes('btn-leave')).map((line) => `${name}: ${line.trim()}`)));
const leaveDisabledInCode = leaveRefs.filter((line) => !/^app\.mjs: \$\('btn-leave'\)\.addEventListener\('click', leaveTable\);$/.test(line));
check('prototype Leave table button exists and no code disables or hides it', leaveTag.includes('data-exit="enabled"') && !/\sdisabled|\shidden/.test(leaveTag) && leaveDisabledInCode.length === 0, leaveDisabledInCode.join(', ') || leaveTag);

const flagProblems = [];
for (const [name, text] of [...protoSources, ...boardSources]) {
  if (name === 'smoke.mjs') continue; // a test script: it names the screenshots it writes
  if (/<img\b/i.test(text)) flagProblems.push(`${name}: an img element`);
  if (/url\(/i.test(text)) flagProblems.push(`${name}: a url() image`);
  if (/\.(png|jpe?g|gif|webp)\b/i.test(text)) flagProblems.push(`${name}: a bitmap file`);
}
const tpCss = read(join(projectDir, 'tp.css'));
if (/url\(/i.test(tpCss)) flagProblems.push('tp.css: a url() image');
check('flags and all other art are inline SVG or CSS: no img element, url() image or bitmap file', flagProblems.length === 0, flagProblems.join('; '));

const keyProblems = [];
for (const [name, text] of boardSources) {
  const visible = visibleText(text);
  if (!/session key moves TEL only between your lobby balance and tables/i.test(visible)) continue;
  if (!/cannot withdraw/i.test(visible)) keyProblems.push(`${name}: does not say the key cannot withdraw`);
  if (!/expire/i.test(visible)) keyProblems.push(`${name}: does not say the key expires`);
}
for (const file of ['Cashier.dc.html', 'PhoneCashier.dc.html', 'Onboard.dc.html', 'Trust.dc.html']) {
  const visible = visibleText(artboardText[file] || '');
  if (!/session key moves TEL only between your lobby balance and tables/i.test(visible)) keyProblems.push(`${file}: the session-key sentence is missing`);
}
check('session-key copy says what the key can do, that it cannot withdraw and that it expires', keyProblems.length === 0, keyProblems.join('; '));

// Numbers that several artboards share. Each rule: when an artboard shows the trigger, it must show the values.
const CANON = [
  { name: 'hand #48,213 seed commitment', when: /#48,213[\s\S]*seed commitment|seed commitment[\s\S]*#48,213/i, need: ['0x9d1e…37b0'] },
  { name: 'hand #48,231 pot', when: /#48,231/, need: ['19,950'] },
  { name: 'hand #48,213 at the hero decision', when: /400 to (call|win)[\s\S]*#48,213|#48,213[\s\S]*400 to (call|win)/i, need: ['1,800', '1,525'] },
  { name: 'buy-in limit left today', when: /buy-in limit/i, need: ['20,300'] },
  { name: 'Okonkwo sample stats', when: /8,412 hands|8\.4k hands/i, need: ['27', '19'] },
];
const canonProblems = [];
for (const [name, text] of boardSources) {
  const visible = visibleText(text);
  for (const rule of CANON) {
    if (!rule.when.test(visible)) continue;
    const missing = rule.need.filter((value) => !visible.includes(value));
    if (missing.length > 0) canonProblems.push(`${name}: ${rule.name} lacks ${missing.join(', ')}`);
  }
}
// The viewer's lobby balance is 4,200 wherever a figure is shown (0 after a self-exclusion sent it to the wallet).
for (const [name, text] of boardSources) {
  const shown = [...visibleText(text).matchAll(/lobby balance\s+([\d,]+)/gi)].map((m) => m[1]);
  const wrong = shown.filter((value) => value !== '4,200' && value !== '0');
  if (wrong.length > 0) canonProblems.push(`${name}: lobby balance shown as ${wrong.join(', ')}`);
}
const PINNED = {
  'Main.dc.html': ['#48,213', '1,800', '1,525'],
  'PhoneTable.dc.html': ['#48,213', '1,800', '1,525'],
  'TableMulti.dc.html': ['#48,213', '1,800', '1,525'],
  'TableShowdown.dc.html': ['#48,231', '19,950', '98%', '2%'],
  'TableWin.dc.html': ['#48,231', '19,950', '9,975'],
  'PhoneTableWin.dc.html': ['#48,231', '19,950', '9,975'],
  'HandHistory.dc.html': ['#48,213', '3,325', '1,525', '0x9d1e…37b0', '0xe05a…7f13'],
  'Trust.dc.html': ['0x9d1e…37b0', '0xe05a…7f13'],
  'Limits.dc.html': ['20,300', '3,000'],
  'TableBuyIn.dc.html': ['20,300'],
  'Profile.dc.html': ['8,412', '27%', '19%'],
};
for (const [file, values] of Object.entries(PINNED)) {
  const visible = visibleText(artboardText[file] || '');
  const missing = values.filter((value) => !visible.includes(value));
  if (missing.length > 0) canonProblems.push(`${file}: lacks ${missing.join(', ')}`);
}
const BALANCE_BAR = ['Blocked', 'Cashier', 'GetTel', 'HandHistory', 'Leaderboard', 'Limits', 'Lobby', 'Main', 'PhoneLobby', 'Profile', 'Settings', 'TableBuyIn', 'TableClassic', 'TableMulti', 'TableShowdown', 'TableWin', 'Tournaments', 'Trust'];
for (const id of BALANCE_BAR) {
  if (!/lobby balance\s+4,200/i.test(visibleText(artboardText[`${id}.dc.html`] || ''))) canonProblems.push(`${id}.dc.html: no "Lobby balance 4,200"`);
}
check('shared sample numbers agree across artboards', canonProblems.length === 0, canonProblems.join('; '));

// A chain fact stated as a number is an invented fact: PLAN marks block time, finality, fees and bridge time as unknown.
const CHAIN_NUMBER = /(block time|finality|final in|final after|confirm(s|ed|ation)? in|gas (price|fee)|network fee|bridge fee|bridge time|arrives in)[^.\[\]]{0,40}?\b\d+(\.\d+)?\s?(s|sec|seconds?|ms|min|minutes?|hours?|gwei|TEL|%)\b/i;
const factProblems = [];
for (const [name, text] of [...boardSources, ...protoSources.filter(([file]) => file === 'index.html')]) {
  const hit = visibleText(text).match(CHAIN_NUMBER);
  if (hit) factProblems.push(`${name}: "${hit[0].slice(0, 80)}"`);
}
const NUMBER_FIRST = /\b\d+(\.\d+)?[- ]?(s|sec|seconds?|minutes?)\b[^.\[\]]{0,30}\b(blocks?|confirmations?|finality|to (be )?final)\b|\binstant(ly)?\b[^.\[\]]{0,30}\b(withdraw\w*|final\w*|settle\w*|deposit\w*)/i;
for (const [name, text] of [...boardSources, ...protoSources.filter(([file]) => file === 'index.html')]) {
  const hit = visibleText(text).match(NUMBER_FIRST);
  if (hit) factProblems.push(`${name}: "${hit[0].slice(0, 80)}"`);
}
check('no chain timing or fee is stated as a number', factProblems.length === 0, factProblems.join('; '));

// 5. Report and pointers
const reportsDir = join(root, 'reports');
const reports = existsSync(reportsDir) ? readdirSync(reportsDir).filter((name) => /poker room/i.test(name)) : [];
check('research report exists in reports/', reports.length > 0);
const plan = read(join(root, 'docs', 'PLAN.md'));
const planSection4 = plan.slice(plan.search(/^## 4/m), plan.search(/^## 5/m));
check('PLAN section 4 points to the spec', planSection4.includes('UI-DESIGN.md'));
const claude = read(join(root, 'CLAUDE.md'));
check('CLAUDE.md maps the spec and docs/design/', claude.includes('docs/UI-DESIGN.md') && claude.includes('docs/design/'));

for (const name of passes) console.log(`ok   ${name}`);
for (const failure of failures) console.log(`FAIL ${failure}`);
console.log(failures.length === 0 ? `DESIGN CHECK PASS (${passes.length} checks)` : `DESIGN CHECK FAIL (${failures.length} of ${passes.length + failures.length})`);
process.exit(failures.length === 0 ? 0 : 1);
