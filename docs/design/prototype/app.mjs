// TelcoinPoker table prototype: wires the engine, bots, views, chain simulation and controls together.
import { TEL, act, addChips, createTable, deriveDeck, formatTel, legalActions, potsOf, randomSeedHex, sha256Hex, sit, startHand } from './engine.mjs';
import { BOTS, CHAT, decide } from './bots.mjs';
import { SPEEDS, createChoreo, endSequence, motion, skipSequence, sleep } from './anim.mjs';
import { createView } from './view.mjs';
import { createChain } from './chain.mjs';
import { sound } from './sound.mjs';
import { createClock, createControls } from './controls.mjs';
import { createReceipts } from './receipt.mjs';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const STORE_KEY = 'tp-proto-settings-v1';
const PERSISTED = ['speed', 'view', 'felt', 'deck', 'cards', 'volume', 'muted', 'unit', 'room'];
const DEFAULTS = { speed: 'normal', view: 'seat', felt: 'teal', deck: '4c', cards: 'm', volume: 0.6, muted: false, unit: 'TEL', room: true, slow: false, resync: false, sitOut: false };
const HERO = { name: 'river_fox', country: 'NL' };
const HERO_BUYIN = 10000n * TEL;
const SMALL_BLIND = 50n * TEL;
const BIG_BLIND = 100n * TEL;
const RESYNC_MS = 4500;
const HAND_PAUSE_MS = 2400;
const OFF_HOLD_MS = 900;
const BIG_SHOWDOWN_BB = 20n;
const SHOWDOWN_CHAT_ODDS = 0.5;
const CHAT_GAP_MS = 14000;
const PORTRAIT_MAX_WIDTH = 700;
const SNAP_THINK_MS = 600;
const LONG_THINK_MS = 1800;
const DRAIN_SHARE = 0.7;
const ALLIN_REACT_ODDS = 1 / 3;
const HERO_WIN_REACT_ODDS = 0.5;
const REACT_DELAY_MS = 500;
// ?scenario=sidepot: the first hand is a three-way all-in. Seat -> stack in TEL; the other seats sit that hand out.
const SIDEPOT_STACKS = { 1: 1000n, 2: 3000n, 4: 3000n };
const SCRIPTED_THINK_MS = 900;

// ---------------------------------------------------------------- settings
function loadSettings() {
  const s = { ...DEFAULTS };
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    for (const k of PERSISTED) if (k in raw && typeof raw[k] === typeof DEFAULTS[k]) s[k] = raw[k];
  } catch { /* storage unavailable in a sandbox */ }
  if (!(s.speed in SPEEDS)) s.speed = 'normal';
  const urlSpeed = params.get('speed');
  if (urlSpeed in SPEEDS) s.speed = urlSpeed;
  return s;
}
function saveSettings() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(PERSISTED.map((k) => [k, settings[k]]))));
  } catch { /* storage unavailable in a sandbox */ }
}

const settings = loadSettings();
const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
let savedSpeed = settings.speed;
if (reducedQuery.matches) settings.speed = 'off';
let autoplay = params.get('autoplay') === '1';

// ---------------------------------------------------------------- objects
const root = $('app');
const view = createView({ roomEl: $('room'), stageEl: $('stage'), settings });
const announce = (text) => { $('live').textContent = text; };
const clock = createClock({ view, sound });
let controls;
let relayerTimer = 0;

const chain = createChain({
  scale: () => Math.max(0.25, SPEEDS[settings.speed]),
  isSlow: () => settings.slow,
  lists: [$('chain-list'), $('chain-list-sheet')],
  counts: [...document.querySelectorAll('[data-chain-count]')],
  onChange: (tx) => { view.updateSeal(tx.id, tx.state); $('chain-n').textContent = String(chain.count()); },
  onStuck: showRelayerBanner,
  onFinal: () => {
    view.inlay.classList.add('is-final');
    setTimeout(() => view.inlay.classList.remove('is-final'), 1400);
  },
});
const choreo = createChoreo({ view, sound, chain, announce, onEvent: onChoreoEvent });
const receipts = createReceipts({ fmt: (w) => view.fmt(w, 2) });
const seq = { active: false };

function showRelayerBanner(tx, seconds) {
  const banner = $('relayer-banner');
  let left = seconds;
  const text = () => { $('relayer-text').textContent = `The relayer is slow. Your browser will send this action itself in ${left} s. You pay this one fee.`; };
  const send = () => {
    clearInterval(relayerTimer);
    chain.sendDirect(tx);
    $('relayer-text').textContent = 'Sent directly from your browser.';
    $('relayer-send').hidden = true;
    settings.slow = false;
    controls.syncDrawer();
    setTimeout(() => { banner.hidden = true; }, 2600);
  };
  $('relayer-send').hidden = false;
  $('relayer-send').onclick = send;
  banner.hidden = false;
  text();
  relayerTimer = setInterval(() => {
    left -= 1;
    if (left <= 0) send(); else text();
  }, 1000);
}

// ---------------------------------------------------------------- settings effects
function rerenderAmounts() {
  const vm = choreo.vm;
  vm.stacks.forEach((w, i) => view.setStack(i, w));
  vm.bets.forEach((w, i) => { if (w > 0n) view.setBet(i, w); });
  choreo.syncPot();
  applySitOutStatus();
}

function applySetting(key, value) {
  settings[key] = value;
  if (key === 'speed') {
    savedSpeed = value;
    motion.set(value);
    root.classList.toggle('mode-off', value === 'off');
  }
  if (key === 'volume' || key === 'muted') sound.set(settings.volume, settings.muted);
  if (key === 'room') sound.room(value);
  if (['view', 'felt', 'deck', 'cards'].includes(key)) view.applySettings();
  if (key === 'unit') { view.applySettings(); rerenderAmounts(); }
  if (key === 'resync' && value) startResync();
  if (key === 'sitOut') { if (table.seats[0]) table.seats[0].sittingOut = value; applySitOutStatus(); }
  if (PERSISTED.includes(key)) saveSettings();
  controls.syncDrawer();
}

reducedQuery.addEventListener('change', (e) => applySetting('speed', e.matches ? 'off' : savedSpeed));

// ---------------------------------------------------------------- pause (resync)
let paused = false;
let pauseWaiters = [];
const gate = () => (paused ? new Promise((r) => pauseWaiters.push(r)) : Promise.resolve());

function startResync() {
  paused = true;
  clock.paused = true;
  $('resync').hidden = false;
  setTimeout(() => {
    paused = false;
    clock.paused = false;
    $('resync').hidden = true;
    settings.resync = false;
    controls.syncDrawer();
    announce('Back in sync. Play resumes.');
    pauseWaiters.splice(0).forEach((r) => r());
  }, RESYNC_MS);
}

// ---------------------------------------------------------------- table
const table = createTable({ seats: 6, smallBlind: SMALL_BLIND, bigBlind: BIG_BLIND, rakeBps: 500, rakeCapBB: 3n });
sit(table, 0, { id: 'hero', name: HERO.name, stack: HERO_BUYIN });
BOTS.forEach((b, i) => sit(table, i + 1, { id: b.name, name: b.name, stack: b.stack * TEL }));
const bustedAt = {};
let handNo = 48212;
let handsDone = 0;
let current = null;
let lastChatAt = 0;

view.build([HERO, ...BOTS]);
view.setBlind(BIG_BLIND);

function applySitOutStatus() {
  if (settings.sitOut) view.setStatus(0, 'Sitting out');
  else view.setStatus(0, '');
  if (!settings.sitOut) view.setStack(0, choreo.vm.stacks[0] ?? table.seats[0].stack);
}

function addTalk(who, text) {
  const log = $('talk-log');
  const row = document.createElement('div');
  const b = document.createElement('b');
  b.textContent = who;
  row.append(b, ' ', text);
  log.append(row);
  while (log.children.length > 3) log.firstChild.remove();
}
function chat(seat, text) {
  choreo.say(seat, text);
  addTalk(view.names[seat], text);
  lastChatAt = performance.now();
}

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const seatedOpponents = (except) => table.seats.map((_, i) => i).filter((i) => i !== 0 && i !== except && table.seats[i] && !table.seats[i].sittingOut);

// A short reaction bubble a moment after the event. It does not use the chat gap, so the usual chat is unchanged.
function react(seat, text) {
  setTimeout(() => {
    choreo.say(seat, text);
    addTalk(view.names[seat], text);
  }, REACT_DELAY_MS + Math.random() * REACT_DELAY_MS);
}

function onChoreoEvent(ev) {
  if (ev.type !== 'action' || ev.action !== 'allin' || Math.random() >= ALLIN_REACT_ODDS) return;
  const others = seatedOpponents(ev.seat);
  if (others.length) react(pick(others), pick(CHAT.allIn));
}

function reactToBigWin(rec) {
  const heroWon = choreo.vm.won?.get(0) ?? 0n;
  const others = rec.seatsIn.filter((i) => i !== 0);
  if (heroWon < BIG_SHOWDOWN_BB * BIG_BLIND || !others.length || Math.random() >= HERO_WIN_REACT_ODDS) return;
  react(pick(others), pick(CHAT.heroWin));
}

// Rare, human lines: thanks after a win, a sigh after a bad beat, a "nh" for a good pot.
function maybeChat(rec, firstEquity) {
  if (performance.now() - lastChatAt < CHAT_GAP_MS) return;
  const bots = rec.seatsIn.filter((i) => i !== 0);
  const winner = rec.winners[0].seat;
  const loser = rec.seatsIn.find((i) => rec.net[i] < 0n && firstEquity?.[i] > 70);
  let line = null;
  if (loser && loser !== 0 && Math.random() < 0.8) line = [loser, pick(CHAT.badBeat)];
  else if (winner !== 0 && rec.pot >= 20n * BIG_BLIND && Math.random() < 0.25) line = [winner, pick(CHAT.thanks)];
  else if (rec.winners[0].handName && Math.random() < 0.14) line = [pick(bots.filter((b) => b !== winner).concat(bots)), pick(CHAT.win)];
  else if (Math.random() < 0.03) line = [pick(bots), pick(CHAT.hello)];
  if (line) setTimeout(() => chat(line[0], line[1]), 700 + Math.random() * 700);
}

// Unequal stacks are set before the deal; the seats outside the scenario sit this one hand out.
let scenarioPending = params.get('scenario') === 'sidepot';
function setupSidepotHand() {
  scenarioPending = false;
  scriptedHand = true;
  table.seats.forEach((s, i) => {
    if (!s) return;
    const stack = SIDEPOT_STACKS[i];
    s.sittingOut = stack === undefined;
    if (stack !== undefined) s.stack = stack * TEL;
  });
}

function resultText(won) {
  if (won.has(0)) return `You won ${view.fmt(won.get(0))}${settings.unit === 'TEL' ? ' TEL' : ''}`;
  return `${[...won.keys()].map((i) => view.names[i]).join(' and ')} won this one`;
}

// After a big showdown, one opponent involved in it says a short line about half the time.
function showdownChat(rec, payout) {
  const showdown = payout.pots.some((p) => p.handName);
  if (!showdown || rec.pot < BIG_SHOWDOWN_BB * BIG_BLIND) return false;
  const involved = rec.seatsIn.filter((i) => i !== 0 && !rec.folded[i]);
  if (!involved.length) return false;
  if (Math.random() < SHOWDOWN_CHAT_ODDS) {
    const seat = involved[Math.floor(Math.random() * involved.length)];
    const pool = rec.net[seat] > 0n ? CHAT.potWon : CHAT.potLost;
    const line = pool[Math.floor(Math.random() * pool.length)];
    setTimeout(() => chat(seat, line), 400 + Math.random() * 300);
  }
  return true;
}

// ---------------------------------------------------------------- decisions
async function thinkFor(ms) {
  const scale = SPEEDS[motion.mode];
  await sleep(ms * scale, { raw: true, skippable: false });
}

// The scripted sidepot hand: everyone shoves when they can raise, otherwise calls.
let scriptedHand = false;
const scriptedDecision = (legal) => ({
  action: legal.canRaise ? { type: 'raise', amount: legal.maxRaiseTo } : legal.callAmount > 0n ? { type: 'call' } : { type: 'check' },
  think: SCRIPTED_THINK_MS,
});

const posIsLate =(hand, seat) => seat === hand.button || hand.players[(hand.players.indexOf(hand.button) + hand.players.length - 1) % hand.players.length] === seat;

async function decisionFor(hand, legal) {
  const seat = legal.seat;
  const hole = hand.hole[seat];
  if (seat === 0 && !autoplay) {
    view.setActing(0);
    sound.turn();
    announce(`Your turn. ${legal.callAmount > 0n ? `${view.fmt(legal.callAmount)} to call.` : 'Check is free.'} Pot ${view.fmt(legal.pot)}.`);
    const mine = await controls.requestAction({ hand, legal, hole });
    view.setActing(null);
    if (mine) return mine;
  }
  controls.setWaiting(hand, hand.hole[0], seat === 0 ? false : hand.inHand[0]);
  const style = seat === 0 ? 'balanced' : BOTS[seat - 1].style;
  const opponents = hand.players.filter((i) => i !== seat && !hand.folded[i]).length;
  const { action, think } = scriptedHand ? scriptedDecision(legal) : decide({ hand, seat, legal, hole, style, late: posIsLate(hand, seat), opponents });
  const scale = SPEEDS[motion.mode];
  view.setActing(seat);
  // Tempo tells: a snap decision gets a marker on its action tag, a long think a ring that visibly drains. Nothing in off mode.
  if (scale > 0 && think < SNAP_THINK_MS) choreo.markSnap(seat);
  const drains = scale > 0 && think >= LONG_THINK_MS;
  clock.start(seat, drains ? { span: (think * scale) / 1000 / DRAIN_SHARE, calm: true } : {});
  await thinkFor(think);
  await gate();
  clock.stop();
  view.setActing(null);
  return action;
}

// ---------------------------------------------------------------- one hand
function sumStacks() {
  return table.seats.reduce((a, s) => a + (s ? s.stack : 0n), 0n);
}

function resetTable() {
  view.clearTags();
  view.clearHoles();
  view.clearBoard();
  view.setEq(null);
  view.setPot(0n);
  view.seats.forEach((_, i) => { view.setFolded(i, false); view.setWinner(i, false); view.setBet(i, 0n); });
  view.dimEl.classList.remove('on');
  view.commitEl.textContent = '';
}

async function handleBusts() {
  BOTS.forEach((b, k) => {
    const i = k + 1;
    if (table.seats[i].stack === 0n && bustedAt[i] !== undefined && bustedAt[i] <= handNo - 2) {
      addChips(table, i, b.stack * TEL);
      delete bustedAt[i];
      announce(`${b.name} rebuys.`);
    }
  });
  if (table.seats[0].stack === 0n) {
    if (autoplay) addChips(table, 0, HERO_BUYIN);
    else {
      $('rebuy').hidden = false;
      $('ab-actions').hidden = true;
      $('ab-status').hidden = true;
      await new Promise((resolve) => { $('btn-rebuy').onclick = resolve; });
      $('rebuy').hidden = true;
      controls.idle();
      addChips(table, 0, HERO_BUYIN);
    }
  }
}

function finish(rec) {
  handsDone += 1;
  receipts.add(rec);
}

async function playHand() {
  await gate();
  await handleBusts();
  table.seats[0].sittingOut = settings.sitOut;
  if (scenarioPending) setupSidepotHand();
  handNo += 1;
  $('hand-no').textContent = handNo.toLocaleString('en-US');
  receipts.nextHand();
  resetTable();
  controls.resetInfo();
  const before = table.seats.map((s) => (s ? s.stack : 0n));
  const sumBefore = sumStacks();
  choreo.reset(before, handNo, BIG_BLIND);
  rerenderAmounts();
  chain.newHand();
  const serverSeed = randomSeedHex();
  const playerSeeds = table.seats.map(() => randomSeedHex());
  const commitment = await sha256Hex(serverSeed);
  const deck = await deriveDeck(serverSeed, playerSeeds);
  const inPlay = table.seats.map((s, i) => (s && !s.sittingOut && s.stack > 0n ? i : -1)).filter((i) => i >= 0);
  chain.add('Seeds committed: everyone cuts the deck', { mine: false });
  await choreo.cut(inPlay, commitment.slice(0, 8));
  await gate();

  const { hand, events } = startHand(table, deck, handNo);
  current = hand;
  if (scriptedHand) table.seats.forEach((s, i) => { if (s) s.sittingOut = i === 0 && settings.sitOut; });
  const batch = async (evs) => {
    const big = evs.some((e) => ['allInShowdown', 'showdown', 'payout'].includes(e.type));
    if (big) seq.active = true;
    await choreo.play(evs, hand);
    if (big) { seq.active = false; endSequence(); }
    return evs;
  };
  const all = [...(await batch(events))];
  controls.setWaiting(hand, hand.hole[0], hand.inHand[0]);
  while (!hand.finished) {
    await gate();
    const legal = legalActions(hand);
    const decision = await decisionFor(hand, legal);
    all.push(...(await batch(act(hand, { seat: legal.seat, ...decision }))));
  }
  controls.idle();
  scriptedHand = false;

  const payout = all.find((e) => e.type === 'payout');
  const dealEv = all.find((e) => e.type === 'deal');
  const finalPots = potsOf(hand);
  const after = table.seats.map((s) => (s ? s.stack : 0n));
  const won = new Map();
  for (const pot of payout.pots) for (const w of pot.winners) {
    const cur = won.get(w.seat) || { seat: w.seat, amount: 0n, handName: pot.handName };
    cur.amount += w.amount;
    won.set(w.seat, cur);
  }
  const rec = {
    no: handNo, names: view.names, seatsIn: hand.players, net: after.map((a, i) => a - before[i]),
    pot: payout.pots.reduce((s, p) => s + p.amount, 0n), rake: hand.rakeTotal,
    winners: [...won.values()].sort((a, b) => (a.amount < b.amount ? 1 : -1)),
    pots: payout.pots.map((p, k) => ({ amount: p.amount, rake: p.rake, winners: p.winners, handName: p.handName, eligible: finalPots[k]?.eligible ?? [] })),
    commitment, serverSeed, playerSeeds, dealOrder: dealEv.order, hole: hand.hole, board: hand.board.slice(),
    rabbit: hand.board.length < 5 ? hand.deck.slice(hand.players.length * 2 + hand.board.length, hand.players.length * 2 + 5) : [],
    folded: hand.folded, txCount: chain.count(),
  };
  const sumAfter = sumStacks();
  if (sumAfter !== sumBefore - hand.rakeTotal) console.error(`Chip conservation failed on hand ${handNo}: before ${sumBefore}, after ${sumAfter}, rake ${hand.rakeTotal}`);
  if (choreo.vm.stacks.some((w, i) => w !== after[i])) console.error(`Displayed stacks differ from the engine on hand ${handNo}`);
  table.seats.forEach((s, i) => { if (s && s.stack === 0n && i > 0) bustedAt[i] = handNo; });
  finish(rec);
  controls.showResult(resultText(choreo.vm.won));
  if (!showdownChat(rec, payout)) maybeChat(rec, choreo.vm.firstEquity);
  reactToBigWin(rec);
  // Hold the result so it can be read: HAND_PAUSE_MS scaled by speed, or a static 900 ms in off mode.
  await sleep(motion.mode === 'off' ? 0 : HAND_PAUSE_MS);
  if (motion.mode === 'off') await sleep(OFF_HOLD_MS, { raw: true });
  controls.resetInfo();
}

// ---------------------------------------------------------------- start, layout, hooks
function chooseLayout() {
  const portrait = window.innerWidth < PORTRAIT_MAX_WIDTH || window.innerHeight > window.innerWidth;
  root.classList.toggle('portrait', portrait);
  view.setLayout(portrait ? 'port' : 'land');
}

function notify(text) {
  const n = $('notice');
  n.textContent = text;
  n.hidden = false;
  setTimeout(() => { n.hidden = true; }, 4200);
}
function leaveTable() {
  applySetting('sitOut', true);
  notify('You are sitting out. Your chips stay in the table contract. Turn off "Sit out" in settings to deal back in.');
}

let startResolve;
const started = new Promise((r) => { startResolve = r; });

controls = createControls({ settings, view, sound, clock, announce, save: saveSettings, onSetting: applySetting });
motion.set(settings.speed);
root.classList.toggle('mode-off', settings.speed === 'off');
view.applySettings();
chooseLayout();
controls.syncDrawer();
controls.idle();
choreo.reset(table.seats.map((s) => s.stack), handNo, BIG_BLIND);
rerenderAmounts();
window.addEventListener('resize', () => { chooseLayout(); view.fit(); });
new ResizeObserver(() => view.fit()).observe($('room'));
$('btn-leave').addEventListener('click', leaveTable);
$('resync-leave').addEventListener('click', leaveTable);
$('btn-chain').addEventListener('click', () => { $('chain-sheet').hidden = !$('chain-sheet').hidden; });
$('sheet-close').addEventListener('click', () => { $('chain-sheet').hidden = true; });
for (const b of document.querySelectorAll('[data-say]')) b.addEventListener('click', () => chat(0, b.dataset.say));
// Audio starts on the first pointer press or key press, so a keyboard-only player gets sound too.
function startAudio() {
  for (const evt of ['pointerdown', 'keydown']) document.removeEventListener(evt, startAudio, true);
  sound.init();
  sound.set(settings.volume, settings.muted);
  sound.room(settings.room);
}
for (const evt of ['pointerdown', 'keydown']) document.addEventListener(evt, startAudio, true);
// Only a click or tap on the table itself skips the running animation (not keys, the drawer or the buttons).
$('stage').addEventListener('pointerdown', () => { if (seq.active) skipSequence(); });

if (params.get('nostart') === '1') {
  $('start').hidden = true;
  startResolve();
} else {
  $('start').classList.add('open');
  $('start-btn').addEventListener('click', () => {
    startAudio();
    $('start').classList.remove('open');
    $('start').hidden = true;
    startResolve();
  });
}

window.__proto = {
  handsPlayed: () => handsDone,
  setSpeed: (mode) => applySetting('speed', mode),
  speed: () => settings.speed,
  autoplay: (on) => { autoplay = Boolean(on); if (autoplay) controls.cancelRequest(); },
  isMuted: () => sound.isMuted(),
  state: () => ({
    street: current && !current.finished ? current.street : current ? 'between hands' : 'idle',
    pot: formatTel(choreo.vm.pot + choreo.vm.bets.reduce((a, b) => a + b, 0n), 2),
    turn: current && !current.finished && current.toAct !== null ? view.names[current.toAct] : null,
    heroStack: formatTel(table.seats[0].stack, 2),
  }),
  runningAnimations: () => document.getAnimations().length,
  pots: () => view.potsShown(),
};

sound.set(settings.volume, settings.muted);
sound.room(settings.room);
(async () => {
  await started;
  for (;;) {
    try {
      await playHand();
    } catch (err) {
      console.error('Hand failed', err);
      await sleep(1500, { raw: true });
    }
  }
})();
