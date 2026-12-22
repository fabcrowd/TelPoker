// The viewer's controls: action bar, sizing, pre-actions, misclick protection, hotkeys, the clock,
// and the settings drawer wiring. All amounts are BigInt wei; slider steps are whole small blinds.
import { TEL } from './engine.mjs';
import { handLine } from './bots.mjs';

const $ = (id) => document.getElementById(id);
const ARM_DELAY_MS = 150;
const CONFIRM_MS = 3200;
const ALLIN_HOLD_MS = 400;
const BASE_SECONDS = 20;
const BANK_SECONDS = 30;
const BANK_STEP = 15;
const LOW_SECONDS = 5;
const PRE_DELAY_MS = 350;
const PREFLOP_PRESETS = [['2.2×', 2200n], ['2.5×', 2500n], ['3×', 3000n], ['4×', 4000n]];
const POSTFLOP_PRESETS = [['25%', 25n], ['33%', 33n], ['50%', 50n], ['75%', 75n]];
const PRE_ORDER = ['checkfold', 'check', 'call', 'callany'];

const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.ceil(s) % 60)).padStart(2, '0')}`;

export function createClock({ view, sound }) {
  let run = null;
  const api = {
    paused: false,
    // span (seconds) with calm: a short ring for an opponent's long think; it drains over the think and never expires or turns red.
    start(seat, { onExpire, hero = false, span = BASE_SECONDS, calm = false }) {
      api.stop();
      run = { seat, hero, onExpire, calm, left: span, cap: span, bank: BANK_SECONDS, inBank: false, last: performance.now(), shownSecond: BASE_SECONDS + 1 };
      view.setRing(seat, 1, '');
      if (hero) view.setTurnLabel(true, 'Your turn');
      run.raf = requestAnimationFrame(frame);
    },
    stop() {
      if (!run) return;
      cancelAnimationFrame(run.raf);
      view.setRing(run.seat, 1, '');
      if (run.hero) { view.setTurnLabel(false); $('clockbar').style.transform = 'scaleX(0)'; }
      run = null;
    },
    addBank() {
      if (!run?.hero || run.bank <= 0) return false;
      const add = Math.min(BANK_STEP, run.bank);
      run.bank -= add;
      run.left += add;
      run.cap = Math.max(run.cap, run.left);
      run.inBank = true;
      return true;
    },
    active: () => run !== null,
  };

  function frame(now) {
    if (!run) return;
    const dt = (now - run.last) / 1000;
    run.last = now;
    if (!api.paused) run.left -= dt;
    if (run.calm && run.left < 0) run.left = 0;
    if (run.left <= 0 && !run.calm) {
      if (!run.inBank && run.bank > 0) {
        run.inBank = true;
        run.left = run.bank;
        run.cap = run.bank;
        run.bank = 0;
      } else {
        const { onExpire } = run;
        api.stop();
        onExpire?.();
        return;
      }
    }
    const frac = run.left / run.cap;
    view.setRing(run.seat, frac, run.inBank ? 'bank' : run.left <= LOW_SECONDS && !run.calm ? 'low' : '');
    if (run.hero) {
      view.setClockText(mmss(run.left));
      $('clockbar').style.transform = `scaleX(${frac})`;
      $('clockbar').classList.toggle('low', run.left <= LOW_SECONDS);
      const sec = Math.ceil(run.left);
      if (sec !== run.shownSecond && run.left <= LOW_SECONDS && !api.paused) sound.tick();
      run.shownSecond = sec;
    }
    run.raf = requestAnimationFrame(frame);
  }
  return api;
}

export function createControls({ settings, view, sound, clock, announce, save, onSetting }) {
  const el = {
    fold: $('act-fold'), call: $('act-call'), raise: $('act-raise'), amt: $('amt'), range: $('range'), presets: $('presets'),
    sizing: $('ab-sizing'), pre: $('ab-pre'), actions: $('ab-actions'), status: $('ab-status'), minus: $('amt-minus'), plus: $('amt-plus'),
  };
  const s = { req: null, legal: null, hand: null, hole: null, amount: 0n, armedAt: 0, confirm: null, confirmTimer: 0, pre: null, presetVals: [], bb: 100n * TEL, sb: 50n * TEL };
  const toTel = (n) => n * TEL;

  const unitSuffix = () => (settings.unit === 'TEL' ? ' TEL' : '');
  const fmt = (wei) => view.fmt(wei);

  // ---------------------------------------------------------------- sizing
  function steps() {
    return Number((s.legal.maxRaiseTo - s.legal.minRaiseTo + s.sb - 1n) / s.sb);
  }
  const clampAmount = (v) => (v < s.legal.minRaiseTo ? s.legal.minRaiseTo : v > s.legal.maxRaiseTo ? s.legal.maxRaiseTo : v);
  const roundSb = (v) => v - (v % s.sb);

  function presetAmounts() {
    const { legal, hand } = s;
    const base = hand.currentBet;
    const call = legal.callAmount;
    const potAfterCall = legal.pot + call;
    const vals = hand.board.length === 0
      ? PREFLOP_PRESETS.map(([, m]) => (base * m) / 1000n)
      : POSTFLOP_PRESETS.map(([, p]) => base + (potAfterCall * p) / 100n);
    vals.push(base + potAfterCall, legal.maxRaiseTo);
    return vals.map((v, i) => (i === 5 ? v : clampAmount(roundSb(v))));
  }

  function buildPresets(preflop = s.hand.board.length === 0) {
    const labels = (preflop ? PREFLOP_PRESETS : POSTFLOP_PRESETS).map(([l]) => l).concat(['Pot', 'All-in']);
    el.presets.replaceChildren(...labels.map((label, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tp-preset';
      b.textContent = label;
      b.dataset.key = i + 1;
      b.addEventListener('click', () => setAmount(s.presetVals[i]));
      b.disabled = !s.req;
      return b;
    }));
  }
  buildPresets(true);

  function setAmount(v) {
    if (!s.legal) return;
    s.amount = clampAmount(v);
    s.confirm = s.confirm === 'fold' ? 'fold' : null;
    renderRaise();
  }

  function renderRaise() {
    const { legal, hand } = s;
    const open = Boolean(s.req) && legal.canRaise;
    const n = steps();
    const idx = n === 0 ? 0 : Math.min(n, Number((s.amount - legal.minRaiseTo) / s.sb));
    el.range.max = String(Math.max(1, n));
    el.range.value = String(s.amount === legal.maxRaiseTo ? Math.max(1, n) : idx);
    const pct = n === 0 ? 100 : (Number(el.range.value) / Math.max(1, n)) * 100;
    $('slider').style.setProperty('--p', pct + '%');
    if (document.activeElement !== el.amt) el.amt.value = settings.unit === 'BB' ? view.fmt(s.amount).replace(' BB', '') : fmt(s.amount);
    [...el.presets.children].forEach((b, i) => b.classList.toggle('on', s.presetVals[i] === s.amount));
    const verb = hand.currentBet === 0n ? 'Bet' : 'Raise';
    const allIn = s.amount === legal.maxRaiseTo;
    const base = legal.pot + legal.callAmount;
    const pctPot = base > 0n ? ((s.amount - hand.currentBet) * 100n) / base : 0n;
    const lbl = el.raise.querySelector('.lbl');
    const sm = el.raise.querySelector('small');
    if (!s.req) { lbl.textContent = 'Raise'; sm.textContent = ''; } else if (s.confirm === 'allin') { lbl.textContent = 'Press again'; sm.textContent = 'to confirm all-in'; } else if (!legal.canRaise) { lbl.textContent = verb; sm.textContent = 'not available'; } else if (allIn) { lbl.textContent = 'All-in'; sm.textContent = `${fmt(s.amount)}${unitSuffix()} · hold`; } else { lbl.textContent = `${verb} to ${fmt(s.amount)}`; sm.textContent = `${pctPot}% of the pot`; }
    el.raise.disabled = !open;
    el.range.disabled = el.amt.disabled = el.minus.disabled = el.plus.disabled = !open;
    [...el.presets.children].forEach((b) => { b.disabled = !open; });
  }

  function renderCallFold() {
    const { legal } = s;
    const lblC = el.call.querySelector('.lbl');
    const smC = el.call.querySelector('small');
    const stack = legal.maxRaiseTo - s.hand.streetBets[0];
    if (!s.req) { lblC.textContent = 'Check or call'; smC.textContent = ''; } else if (legal.canCheck) { lblC.textContent = 'Check'; smC.textContent = ''; } else {
      lblC.textContent = s.confirm === 'allincall' ? 'Press again' : 'Call';
      smC.textContent = s.confirm === 'allincall' ? 'to confirm all-in' : legal.callAmount >= stack ? `All-in ${fmt(legal.callAmount)} · hold` : `${fmt(legal.callAmount)}${unitSuffix()}`;
    }
    el.fold.firstChild.textContent = s.confirm === 'fold' ? 'Check is free. Fold anyway?' : 'Fold';
    el.fold.classList.toggle('confirm', s.confirm === 'fold');
  }

  // ---------------------------------------------------------------- turn handling
  function disarm() {
    s.confirm = null;
    clearTimeout(s.confirmTimer);
  }
  function arm(kind) {
    s.confirm = kind;
    clearTimeout(s.confirmTimer);
    s.confirmTimer = setTimeout(() => { s.confirm = null; refresh(); }, CONFIRM_MS);
    refresh();
  }

  function submit(action) {
    if (!s.req) return;
    const { resolve } = s.req;
    s.req = null;
    releaseHold();
    disarm();
    clock.stop();
    setTurnUi(false);
    // The price the viewer just answered is no longer owed; the next table update fills these in again.
    $('info-call').textContent = 'Nothing to call';
    $('info-odds').textContent = 'none';
    resolve(action);
  }

  function setTurnUi(on) {
    for (const b of [el.fold, el.call, el.raise]) b.disabled = !on;
    $('actionbar').classList.toggle('my-turn', on);
    if (!on) refresh();
  }

  function refresh() {
    if (!s.legal) return;
    renderCallFold();
    renderRaise();
  }

  const pressFold = (fromKey) => {
    if (!s.req || (!fromKey && performance.now() < s.armedAt)) return;
    if (s.legal.canCheck && s.confirm !== 'fold') return arm('fold');
    submit({ type: 'fold' });
  };
  const pressCall = (fromKey) => {
    if (!s.req || (!fromKey && performance.now() < s.armedAt)) return;
    if (s.legal.canCheck) return submit({ type: 'check' });
    const stack = s.legal.maxRaiseTo - s.hand.streetBets[0];
    if (s.legal.callAmount >= stack && settings.confirmAllIn !== false && s.confirm !== 'allincall') return arm('allincall');
    submit({ type: 'call' });
  };
  const pressRaise = (fromKey) => {
    if (!s.req || !s.legal.canRaise || (!fromKey && performance.now() < s.armedAt)) return;
    if (s.amount === s.legal.maxRaiseTo && s.confirm !== 'allin') return arm('allin');
    submit({ type: 'raise', amount: s.amount });
  };

  // Resolves with the viewer's action, or null when cancelled (autoplay switched on).
  function requestAction({ hand, legal, hole }) {
    s.hand = hand;
    s.legal = legal;
    s.hole = hole;
    s.bb = hand.table.config.bigBlind;
    s.sb = hand.table.config.smallBlind;
    s.presetVals = presetAmounts();
    buildPresets();
    s.amount = legal.minRaiseTo;
    s.armedAt = performance.now() + ARM_DELAY_MS;
    disarm();
    showPre(false);
    return new Promise((resolve) => {
      s.req = { resolve };
      setTurnUi(true);
      refresh();
      updateInfo(hand, hole);
      const pre = takePre(legal);
      if (pre) { setTimeout(() => { if (s.req) submit(pre); }, PRE_DELAY_MS); return; }
      clock.start(0, { hero: true, onExpire: () => submit(legal.canCheck ? { type: 'check' } : { type: 'fold' }) });
    });
  }

  function cancelRequest() {
    if (!s.req) return;
    const { resolve } = s.req;
    s.req = null;
    releaseHold();
    disarm();
    clock.stop();
    setTurnUi(false);
    resolve(null);
  }

  // ---------------------------------------------------------------- pre-actions
  function takePre(legal) {
    const p = s.pre;
    s.pre = null;
    renderPre();
    if (!p) return null;
    if (p.kind === 'checkfold') return { type: legal.canCheck ? 'check' : 'fold' };
    if (p.kind === 'check') return legal.canCheck ? { type: 'check' } : null;
    if (p.kind === 'call') return !legal.canCheck && legal.callAmount === p.amount ? { type: 'call' } : null;
    return legal.canCheck ? { type: 'check' } : { type: 'call' };
  }

  function renderPre() {
    for (const b of el.pre.querySelectorAll('[data-pre]')) {
      const on = s.pre?.kind === b.dataset.pre;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
  }

  // Called after every update while the viewer is waiting. Drops a pre-action when its bet changed.
  function setWaiting(hand, hole, inHand) {
    const live = inHand && !hand.finished && !hand.folded[0] && !hand.allIn[0];
    showPre(live);
    if (!live) {
      s.pre = null;
      renderPre();
      const text = !inHand ? 'Waiting for the next hand' : hand.folded[0] ? 'You folded' : 'You are all-in';
      $('hand-line').textContent = text;
      setBar('calm', !inHand ? idleText() : hand.folded[0] ? 'You folded. Watching this hand.' : 'You are all-in. Watching this hand.');
      $('info-call').textContent = 'Nothing to call';
      $('info-odds').textContent = 'none';
      return;
    }
    const owed = hand.currentBet - hand.streetBets[0];
    const stack = hand.table.seats[0].stack;
    const call = owed < stack ? owed : stack;
    s.waitingCall = call;
    const b = $('pre-call');
    b.lastChild.textContent = call > 0n ? `Call ${fmt(call)}` : 'Call';
    if (s.pre?.kind === 'call' && s.pre.amount !== call) s.pre = null;
    if (s.pre?.kind === 'check' && call > 0n) s.pre = null;
    renderPre();
    updateInfo(hand, hole);
  }

  function togglePre(kind) {
    if (s.req || el.pre.hidden) return;
    if (s.pre?.kind === kind) s.pre = null;
    else s.pre = { kind, amount: kind === 'call' ? s.waitingCall : 0n };
    if (kind === 'call' && s.waitingCall === 0n) s.pre = null;
    renderPre();
  }

  // One of three bar layouts: sizing plus buttons (turn), pre-select plus buttons, or a calm status line.
  // The hidden elements stay in the DOM.
  function showPre(on) {
    setBar(on ? 'pre' : 'turn');
    if (!on) return;
    for (const b of [el.fold, el.call, el.raise]) b.disabled = true;
  }

  function setBar(mode, text = '') {
    s.bar = mode;
    s.idle = false;
    const calm = mode === 'calm';
    el.pre.hidden = mode !== 'pre';
    el.sizing.hidden = mode !== 'turn';
    el.actions.hidden = calm;
    el.status.hidden = !calm;
    el.status.textContent = calm ? text : '';
  }

  const idleText = () => (settings.sitOut ? 'Sitting out. Untick Sit out to be dealt in.' : 'Dealing the next hand.');

  // The viewer's hand panel: the outcome during the result hold, then back to waiting.
  function showResult(text) {
    $('hand-line').textContent = text;
    $('info-call').textContent = 'Nothing to call';
    $('info-odds').textContent = 'none';
  }

  // ---------------------------------------------------------------- hand strength and pot odds
  function updateInfo(hand, hole) {
    if (!hole) { $('hand-line').textContent = 'Waiting for the deal'; return; }
    const owed = hand.currentBet - hand.streetBets[0];
    const stack = hand.table.seats[0].stack;
    const call = owed < stack ? owed : stack;
    const pot = hand.committed.reduce((a, b) => a + b, 0n);
    $('hand-line').textContent = handLine(hole, hand.board);
    $('info-call').textContent = call > 0n ? `${fmt(call)} to win ${fmt(pot)}` : 'Nothing to call';
    $('info-odds').textContent = call > 0n ? `${Number((call * 1000n) / (pot + call)) / 10}%` : 'none';
  }

  // ---------------------------------------------------------------- hotkeys
  const typing = (t) => t instanceof HTMLElement && (t.tagName === 'INPUT' && t.type !== 'range' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || $('start').classList.contains('open')) return;
    const k = e.key.toLowerCase();
    if (e.target === el.amt) {
      if (k === 'enter') { commitInput(); pressRaise(true); e.preventDefault(); }
      return;
    }
    if (typing(e.target)) return;
    if (k === 'm') return toggleMute();
    if (k === 'b') { onSetting('unit', settings.unit === 'TEL' ? 'BB' : 'TEL'); return; }
    if (k === 't') { if (clock.addBank()) announce('Time bank added.'); return; }
    const onButton = e.target instanceof HTMLElement && e.target.closest('button, [role=switch]');
    if (k === ' ' && !onButton) { e.preventDefault(); togglePre(PRE_ORDER[0]); return; }
    if (!s.req || (k === 'enter' && onButton)) return;
    if (k === 'f') pressFold(true);
    else if (k === 'c') pressCall(true);
    else if (k === 'r') { if (s.legal.canRaise) { el.amt.focus(); el.amt.select(); } } else if (k === 'enter') pressRaise(true);
    else if (k === '+' || k === '=') setAmount(s.amount + s.bb);
    else if (k === '-' || k === '_') setAmount(s.amount - s.bb);
    else if (/^[1-6]$/.test(k)) { if (s.legal.canRaise) setAmount(s.presetVals[Number(k) - 1]); } else return;
    e.preventDefault();
  }

  function toggleMute() {
    onSetting('muted', !settings.muted);
  }

  // The typed amount is whole TEL (or BB with one decimal in BB mode), parsed without floats.
  function commitInput() {
    const text = el.amt.value.replace(/[,\s]|BB|TEL/gi, '');
    const m = /^(\d+)(?:\.(\d))?$/.exec(text);
    if (m && s.legal) {
      s.confirm = null;
      s.amount = clampAmount(settings.unit === 'BB' ? BigInt(m[1]) * s.bb + (BigInt(m[2] || 0) * s.bb) / 10n : toTel(BigInt(m[1])));
    }
    el.amt.blur();
    renderRaise();
  }

  // ---------------------------------------------------------------- wiring
  el.fold.addEventListener('click', () => pressFold(false));
  // All-in with a mouse or finger needs a 400 ms hold while the button fills. A quick click does nothing.
  // The keyboard keeps its own path: activate twice within the timeout ("Press again to confirm all-in").
  let hold = null;
  const callStack = () => s.legal.maxRaiseTo - s.hand.streetBets[0];
  const allInCall = () => Boolean(s.req) && !s.legal.canCheck && s.legal.callAmount >= callStack() && settings.confirmAllIn !== false;
  const allInRaise = () => Boolean(s.req) && s.legal.canRaise && s.amount === s.legal.maxRaiseTo;
  function releaseHold() {
    if (!hold) return;
    clearTimeout(hold.timer);
    hold.btn.classList.remove('holding');
    hold = null;
  }
  function wireHold(btn, eligible, commit, press) {
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !eligible() || performance.now() < s.armedAt) return;
      releaseHold();
      btn.classList.add('holding');
      hold = { btn, timer: setTimeout(() => { releaseHold(); commit(); }, ALLIN_HOLD_MS) };
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) btn.addEventListener(type, () => { if (hold?.btn === btn) releaseHold(); });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    btn.addEventListener('click', (e) => {
      if (e.detail > 0 && eligible()) return;
      press(false);
    });
  }
  wireHold(el.call, allInCall, () => submit({ type: 'call' }), pressCall);
  wireHold(el.raise, allInRaise, () => submit({ type: 'raise', amount: s.amount }), pressRaise);
  el.minus.addEventListener('click', () => setAmount(s.amount - s.bb));
  el.plus.addEventListener('click', () => setAmount(s.amount + s.bb));
  el.amt.addEventListener('focus', () => el.amt.select());
  el.amt.addEventListener('change', commitInput);
  el.range.addEventListener('input', () => {
    if (!s.legal) return;
    const v = Number(el.range.value);
    setAmount(v >= steps() ? s.legal.maxRaiseTo : s.legal.minRaiseTo + BigInt(v) * s.sb);
  });
  for (const b of el.pre.querySelectorAll('[data-pre]')) b.addEventListener('click', () => togglePre(b.dataset.pre));
  document.addEventListener('keydown', onKey);

  function syncDrawer() {
    for (const seg of document.querySelectorAll('.tp-seg[data-setting]')) {
      for (const b of seg.children) {
        const on = b.dataset.value === String(settings[seg.dataset.setting]);
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      }
    }
    for (const t of document.querySelectorAll('.tp-toggle[data-setting]')) {
      t.classList.toggle('on', Boolean(settings[t.dataset.setting]));
      t.setAttribute('aria-checked', String(Boolean(settings[t.dataset.setting])));
    }
    $('set-vol').value = String(Math.round(settings.volume * 100));
    $('opt-bb').classList.toggle('on', settings.unit === 'BB');
    $('opt-sitout').classList.toggle('on', settings.sitOut);
    $('btn-mute').setAttribute('aria-pressed', String(settings.muted));
    $('btn-mute').classList.toggle('is-muted', settings.muted);
    $('btn-mute').setAttribute('aria-label', settings.muted ? 'Unmute sound (M)' : 'Mute sound (M)');
    if (s.legal) refresh();
    if (s.bar === 'calm' && s.idle) setBar('calm', idleText());
  }

  for (const seg of document.querySelectorAll('.tp-seg[data-setting]')) {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) onSetting(seg.dataset.setting, b.dataset.value);
    });
  }
  for (const t of document.querySelectorAll('.tp-toggle[data-setting]')) t.addEventListener('click', () => onSetting(t.dataset.setting, !settings[t.dataset.setting]));
  $('set-vol').addEventListener('input', (e) => onSetting('volume', Number(e.target.value) / 100));
  $('opt-bb').addEventListener('click', () => onSetting('unit', settings.unit === 'BB' ? 'TEL' : 'BB'));
  $('opt-sitout').addEventListener('click', () => onSetting('sitOut', !settings.sitOut));
  $('btn-mute').addEventListener('click', toggleMute);

  const drawer = $('drawer');
  const setDrawer = (open) => {
    drawer.hidden = !open;
    $('btn-settings').setAttribute('aria-expanded', String(open));
    if (open) drawer.querySelector('button').focus({ preventScroll: true });
  };
  $('btn-settings').addEventListener('click', () => setDrawer(drawer.hidden));
  $('drawer-close').addEventListener('click', () => { setDrawer(false); $('btn-settings').focus(); });
  drawer.addEventListener('keydown', (e) => { if (e.key === 'Escape') setDrawer(false); });

  return { requestAction, cancelRequest, setWaiting, updateInfo, syncDrawer, isMyTurn: () => Boolean(s.req), idle: () => { setTurnUi(false); setBar('calm', idleText()); s.idle = true; }, showResult, resetInfo: () => showResult('Waiting for the deal'), save };
}
