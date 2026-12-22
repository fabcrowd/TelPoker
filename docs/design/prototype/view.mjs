// DOM for the table stage: layouts, seats, cards, chips, pot, board. No game rules live here.
import { formatTel, TEL } from './engine.mjs';
import { animate } from './anim.mjs';

// Positions are stage coordinates (the stage is a fixed design size scaled to fit).
// Seat order starts with the viewer at the bottom and runs clockwise (UI-DESIGN 5.2).
export const LAYOUTS = {
  land: {
    w: 1440, h: 724, table: { l: 150, t: 84, w: 1140, h: 510 },
    seats: [[720, 640], [158, 456], [317, 145], [720, 65], [1123, 145], [1282, 456]],
    side: ['c', 'l', 'l', 't', 'r', 'r'],
    bets: [[720, 418], [400, 404], [440, 234], [830, 246], [1000, 234], [1040, 404]],
    dealer: [[566, 640], [100, 408], [259, 97], [660, 30], [1181, 97], [1340, 408]],
    deck: [556, 222], pot: [720, 200], board: [720, 322], hero: [720, 522], name: [720, 238], lamp: [720, 480],
  },
  port: {
    w: 390, h: 560, table: { l: 22, t: 18, w: 346, h: 524 },
    seats: [[195, 520], [35, 348], [35, 176], [195, 44], [355, 176], [355, 348]],
    side: ['c', 'l', 'l', 't', 'r', 'r'],
    bets: [[195, 332], [112, 318], [136, 214], [278, 104], [254, 214], [278, 318]],
    dealer: [[60, 520], [66, 302], [66, 130], [146, 36], [324, 130], [324, 302]],
    deck: [138, 108], pot: [195, 160], board: [195, 254], hero: [195, 402], name: [195, 90], lamp: [195, 400],
  },
};

const AV = (bg, body, skin, hairPath, hair) =>
  `<svg viewBox="0 0 60 60" style="width:100%;height:100%;border-radius:50%" aria-hidden="true"><circle cx="30" cy="30" r="30" fill="${bg}"/><path d="M8 60c0-13 10-20 22-20s22 7 22 20z" fill="${body}"/><circle cx="30" cy="25" r="11" fill="${skin}"/><path d="${hairPath}" fill="${hair}"/></svg>`;
const AVATARS = [
  AV('#c9963a', '#3d2c22', '#d9a77e', 'M19 23c0-8 5-12 11-12s11 4 11 12c-3-4-7-6-11-6s-8 2-11 6z', '#3d2c22'),
  AV('#8a3345', '#40131d', '#f3d9c0', 'M17 30c-3-12 4-20 13-20s16 8 13 20c-1-8-6-12-13-12s-12 4-13 12z', '#14181b'),
  AV('#1f6f5c', '#0f3d33', '#7a4a2e', 'M19 22c0-7 5-11 11-11s11 4 11 11c-3-3-7-4-11-4s-8 1-11 4z', '#17110d'),
  AV('#5b4a7a', '#2c2540', '#e8c4a2', 'M18 27c-2-10 4-17 12-17s14 7 12 17c-2-6-6-9-12-9s-10 3-12 9z', '#c9963a'),
  AV('#2a5f8f', '#162f48', '#f0d2b6', 'M19 24c-1-8 4-13 11-13s12 5 11 13c-2-5-6-7-11-7s-9 2-11 7z', '#6b4a2a'),
  AV('#46525a', '#1e252a', '#e2b998', 'M19 21c1-6 5-10 11-10s10 4 11 10c-3-2-7-3-11-3s-8 1-11 3z', '#8d9ca6'),
];
const FLAGS = {
  NL: ['0 0 3 3', 'Netherlands', '<rect width="3" height="1" fill="#ae1c28"/><rect y="1" width="3" height="1" fill="#fff"/><rect y="2" width="3" height="1" fill="#21468b"/>'],
  JP: ['0 0 3 2', 'Japan', '<rect width="3" height="2" fill="#fff"/><circle cx="1.5" cy="1" r="0.6" fill="#bc002d"/>'],
  NG: ['0 0 3 2', 'Nigeria', '<rect width="1" height="2" fill="#008751"/><rect x="1" width="1" height="2" fill="#fff"/><rect x="2" width="1" height="2" fill="#008751"/>'],
  DE: ['0 0 3 3', 'Germany', '<rect width="3" height="1" fill="#111"/><rect y="1" width="3" height="1" fill="#d00"/><rect y="2" width="3" height="1" fill="#fc0"/>'],
  SE: ['0 0 16 10', 'Sweden', '<rect width="16" height="10" fill="#006aa7"/><rect x="5" width="2" height="10" fill="#fecc00"/><rect y="4" width="16" height="2" fill="#fecc00"/>'],
  PL: ['0 0 3 2', 'Poland', '<rect width="3" height="1" fill="#fff"/><rect y="1" width="3" height="1" fill="#dc143c"/>'],
};
const PATHS = {
  s: 'M12 2C12 2 3 9.6 3 14.3 3 17 5.1 19 7.6 19c1.5 0 2.8-.7 3.6-1.8L9.8 22h4.4l-1.4-4.8c.8 1.1 2.1 1.8 3.6 1.8 2.5 0 4.6-2 4.6-4.7C21 9.6 12 2 12 2z',
  h: 'M12 21.5C12 21.5 2.5 14.6 2.5 8.6 2.5 5.5 4.9 3.2 7.8 3.2c1.7 0 3.2.8 4.2 2.2 1-1.4 2.5-2.2 4.2-2.2 2.9 0 5.3 2.3 5.3 5.4 0 6-9.5 12.9-9.5 12.9z',
  c: 'M12 2.2a4.4 4.4 0 0 1 3.6 6.9 4.4 4.4 0 1 1-2.5 7.4L14.4 22H9.6l1.3-5.5a4.4 4.4 0 1 1-2.5-7.4A4.4 4.4 0 0 1 12 2.2z',
  d: 'M12 1.8 20 12 12 22.2 4 12z',
};
const SUIT_NAME = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };
const RANK_NAME = { 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', T: 'ten', J: 'jack', Q: 'queen', K: 'king', A: 'ace' };
const CHIP_CLASS = { 1: '', 5: 'v5', 25: 'v25', 100: 'v100', 500: 'v500', 1000: 'v1k', 5000: 'v5k' };
const DENOMINATIONS = [5000, 1000, 500, 100, 25, 5, 1];
const MAX_CHIPS = 5;
const RING_LENGTH = 207.3;
const FAN = ['-6deg', '5deg'];
const LAMP_MS = 300;
const LAMP_LEAN_PX = -28;
const LAMP_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const HERO_LIFT_PX = 6;
const LIFT_MS = 420;

export const cardName = (code) => `${RANK_NAME[code[0]][0].toUpperCase()}${RANK_NAME[code[0]].slice(1)} of ${SUIT_NAME[code[1]]}`;

const h = (tag, cls, html) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (html !== undefined) el.innerHTML = html;
  return el;
};

export function paintCard(el, code) {
  el.classList.remove('s', 'h', 'd', 'c', 'back');
  if (!code) {
    el.classList.add('back');
    el.innerHTML = '';
    el.removeAttribute('data-code');
    el.setAttribute('aria-label', 'Card, face down');
    return el;
  }
  const rank = code[0] === 'T' ? '10' : code[0];
  const path = `<path d="${PATHS[code[1]]}"/>`;
  el.classList.add(code[1]);
  el.innerHTML = `<span class="rk">${rank}</span><svg class="st" viewBox="0 0 24 24" aria-hidden="true">${path}</svg><svg class="pip" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
  el.dataset.code = code;
  el.setAttribute('aria-label', cardName(code));
  return el;
}

export function cardEl(code) {
  const el = h('div', 'tp-card');
  el.setAttribute('role', 'img');
  return paintCard(el, code);
}

export function chipStack(wei) {
  let rest = wei / TEL;
  const chips = [];
  for (const d of DENOMINATIONS) {
    while (rest >= BigInt(d) && chips.length < MAX_CHIPS) {
      chips.push(d);
      rest -= BigInt(d);
    }
  }
  if (!chips.length) chips.push(1);
  return `<span class="tp-chipstack" aria-hidden="true">${chips.map((d) => `<i class="tp-chip ${CHIP_CLASS[d]}"></i>`).join('')}</span>`;
}

export function createView({ roomEl, stageEl, settings }) {
  const view = { scale: 1, layoutName: 'land', seats: [], holes: [], bets: [], tags: [], names: [] };
  const L = () => LAYOUTS[view.layoutName];
  let bbWei = 100n * TEL;

  const q = (sel) => stageEl.querySelector(sel);
  const pos = (el, [x, y]) => {
    el.style.left = x + 'px';
    el.style.top = y + 'px';
  };

  view.setBlind = (bb) => { bbWei = bb; };
  // Whole amounts stay whole; a fractional amount shows up to two decimals so parts add up to the total.
  view.fmt = (wei, decimals = 2) => {
    if (settings.unit === 'BB') {
      const tenths = Number((wei * 10n) / bbWei) / 10;
      return `${tenths.toLocaleString('en-US', { maximumFractionDigits: 1 })} BB`;
    }
    return formatTel(wei, decimals);
  };

  view.pt = (el) => {
    const r = el.getBoundingClientRect();
    const s = stageEl.getBoundingClientRect();
    return { x: (r.left + r.width / 2 - s.left) / view.scale, y: (r.top + r.height / 2 - s.top) / view.scale };
  };
  view.point = (name) => ({ x: L()[name][0], y: L()[name][1] });
  view.betSpot = (i) => ({ x: L().bets[i][0], y: L().bets[i][1] });
  view.seatPoint = (i) => ({ x: L().seats[i][0], y: L().seats[i][1] });
  view.pan = (i) => (L().seats[i][0] - L().w / 2) / (L().w / 2);

  // Fit the stage between the top bar and the action bar.
  view.fit = () => {
    const r = roomEl.getBoundingClientRect();
    const s = Math.min(r.width / L().w, r.height / L().h);
    view.scale = s;
    const x = (r.width - L().w * s) / 2;
    const y = (r.height - L().h * s) / 2;
    stageEl.style.width = L().w + 'px';
    stageEl.style.height = L().h + 'px';
    stageEl.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
    roomEl.style.setProperty('--s', String(s));
    roomEl.style.setProperty('--ox', x + 'px');
    roomEl.style.setProperty('--oy', y + 'px');
  };

  view.place = () => {
    const lay = L();
    const t = q('.tp-table-wrap');
    Object.assign(t.style, { left: lay.table.l + 'px', top: lay.table.t + 'px', width: lay.table.w + 'px', height: lay.table.h + 'px' });
    t.classList.toggle('flat', settings.view === 'classic' || view.layoutName === 'port');
    view.seats.forEach((el, i) => {
      pos(el, lay.seats[i]);
      el.dataset.side = lay.side[i];
      el.classList.toggle('far', i > 0 && settings.view !== 'classic' && view.layoutName === 'land' && lay.seats[i][1] < 300);
    });
    view.bets.forEach((el, i) => {
      if (el) {
        pos(el, lay.bets[i]);
        el.classList.toggle('rev', lay.side[i] === 'r');
      }
    });
    pos(view.dealerEl, lay.dealer[view.button ?? 0]);
    for (const [key, name] of [['deckEl', 'deck'], ['potEl', 'pot'], ['boardEl', 'board'], ['heroEl', 'hero'], ['nameEl', 'name']]) pos(view[key], lay[name]);
    pos(view.lampEl, lay.lamp);
    pos(view.commitEl, view.layoutName === 'port' ? [lay.deck[0] - 48, lay.deck[1] - 32] : [lay.deck[0], lay.deck[1] - 46]);
    pos(view.eqbarEl, [lay.board[0], lay.board[1] + (view.layoutName === 'port' ? 44 : 64)]);
  };

  view.setLayout = (name) => {
    view.layoutName = name;
    stageEl.classList.toggle('portrait', name === 'port');
    view.place();
    view.fit();
  };

  view.build = (players) => {
    stageEl.replaceChildren();
    view.names = players.map((p) => p.name);
    stageEl.innerHTML = `<div class="tp-table-wrap"><div class="tp-table-plane"><div class="tp-rail"></div><div class="tp-inlay"></div><div class="tp-felt"><div class="tp-betline"></div><div class="tp-felt-mark">TELCOINPOKER</div></div></div></div><div class="roomdim" aria-hidden="true"></div>`;
    view.inlay = q('.tp-inlay');
    view.dimEl = q('.roomdim');
    view.warmEl = h('div', 'warm');
    view.warmEl.setAttribute('aria-hidden', 'true');
    stageEl.append(view.warmEl);
    view.lampEl = h('div', 'pos lamp');
    view.lampEl.setAttribute('aria-hidden', 'true');
    view.heroTurn = false;
    stageEl.append(view.lampEl);
    view.deckEl = h('div', 'pos deck', '<div class="tp-card back"></div><div class="tp-card back"></div><div class="tp-card back"></div>');
    view.commitEl = h('div', 'pos commit tp-tag tel');
    view.potEl = h('div', 'pos tp-pot', '<span class="label">Pot</span><span class="total">0</span><span class="pots"></span>');
    view.nameEl = h('div', 'pos handname');
    view.boardEl = h('div', 'pos board', Array.from({ length: 5 }, () => '<div class="tp-card slot"></div>').join(''));
    view.eqbarEl = h('div', 'pos eqbar');
    view.heroEl = h('div', 'pos hero-hand');
    view.dealerEl = h('span', 'pos tp-dealer', 'D');
    view.dealerEl.setAttribute('role', 'img');
    view.dealerEl.setAttribute('aria-label', 'Dealer button');
    stageEl.append(view.deckEl, view.commitEl, view.potEl, view.nameEl, view.boardEl, view.eqbarEl);
    view.seats = players.map((p, i) => buildSeat(p, i));
    view.holes = players.map((_, i) => (i === 0 ? view.heroEl : view.seats[i].querySelector('.cardsbox')));
    stageEl.append(...view.seats, view.heroEl, view.dealerEl);
    view.bets = Array(players.length).fill(null);
    view.setLayout(view.layoutName);
  };

  function buildSeat(p, i) {
    const [vb, label, shapes] = FLAGS[p.country];
    const hero = i === 0;
    const el = h('div', 'tp-seat' + (hero ? ' is-hero' : ''));
    el.dataset.seat = i;
    el.innerHTML = `${hero ? '' : '<div class="cardsbox"></div>'}
      <div class="tp-avatar">${AVATARS[i]}<svg class="ring idle" viewBox="0 0 72 72" aria-hidden="true"><circle class="trk" cx="36" cy="36" r="33"/><circle class="bar" cx="36" cy="36" r="33" stroke-dasharray="${RING_LENGTH}" stroke-dashoffset="0"/></svg><svg class="flag" viewBox="${vb}" preserveAspectRatio="none" aria-label="${label}" role="img">${shapes}</svg></div>
      <div class="tp-plate"><div class="pl-main"><div class="name">${p.name}${hero ? ' <span class="c-3">· you</span>' : ''}</div><div class="stack">0</div></div>${hero ? '<div class="turnbox"><div class="t-micro">Your turn</div><div class="t-num clock">0:20</div></div>' : ''}</div>
      <div class="tagslot"></div><div class="eq" hidden></div>`;
    return el;
  }

  const seatQ = (i, sel) => view.seats[i].querySelector(sel);

  view.setStack = (i, wei) => { seatQ(i, '.stack').textContent = view.fmt(wei); };
  view.setPot = (wei) => { q('.tp-pot .total').textContent = view.fmt(wei); view.potEl.classList.toggle('is-empty', wei === 0n); };
  // One small labeled chip per pot ("Main 3,000"); an empty list clears the row.
  view.setPots = (list) => {
    q('.tp-pot .pots').replaceChildren(...list.map(({ label, wei }) => {
      const chip = h('span', 'potchip');
      chip.dataset.label = label;
      chip.dataset.amount = view.fmt(wei);
      chip.append(h('span', 'pl', label), h('b', '', chip.dataset.amount));
      return chip;
    }));
  };
  view.potsShown = () => [...stageEl.querySelectorAll('.tp-pot .potchip')].map((c) => ({ label: c.dataset.label, amount: c.dataset.amount }));
  view.markSnap = (i) => {
    const tag = seatQ(i, '.tagslot .tp-act');
    if (!tag) return null;
    const m = h('span', 'tp-snap', 'snap');
    tag.append(m);
    return m;
  };
  // A status replaces the stack text until the next setStack call.
  view.setStatus = (i, text) => {
    view.seats[i].classList.toggle('is-out', Boolean(text));
    if (text) seatQ(i, '.stack').textContent = text;
  };
  view.setFolded = (i, on) => view.seats[i].classList.toggle('is-folded', on);
  view.setWinner = (i, on) => view.seats[i].classList.toggle('is-winner', on);
  view.setActing = (i) => {
    view.seats.forEach((el, k) => {
      el.classList.toggle('is-acting', k === i);
      el.classList.toggle('a-turn', k === i);
      el.querySelector('.ring').classList.toggle('idle', k !== i);
    });
    view.setHeroTurn(i === 0);
  };
  // The hero's turn: the lamp leans toward the hero seat and the hole cards lift and settle. Transform and opacity only.
  view.setHeroTurn = (on) => {
    if (on === view.heroTurn) return;
    view.heroTurn = on;
    view.lampEl.classList.toggle('on', on);
    animate(view.lampEl, on
      ? [{ opacity: 0, transform: `translateY(${LAMP_LEAN_PX}px)` }, { opacity: 1, transform: 'none' }]
      : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${LAMP_LEAN_PX}px)` }], { ms: LAMP_MS, ease: LAMP_EASE, fill: 'backwards' });
    if (on) for (const card of view.cardsOf(0)) animate(card, [{ transform: 'none' }, { transform: `translateY(-${HERO_LIFT_PX}px)`, offset: 0.4 }, { transform: 'none' }], { ms: LIFT_MS, ease: LAMP_EASE, fill: 'none' });
  };
  view.setRing = (i, frac, mode) => {
    const bar = seatQ(i, '.ring .bar');
    bar.style.strokeDashoffset = String(RING_LENGTH * (1 - Math.max(0, Math.min(1, frac))));
    bar.classList.toggle('low', mode === 'low');
    bar.classList.toggle('bank', mode === 'bank');
  };
  view.setClockText = (text) => { seatQ(0, '.clock').textContent = text; };
  view.setTurnLabel = (on, text) => {
    const box = seatQ(0, '.turnbox');
    box.classList.toggle('show', on);
    if (text) box.querySelector('.t-micro').textContent = text;
  };

  view.setTag = (i, kind, text, tx) => {
    const slot = seatQ(i, '.tagslot');
    slot.innerHTML = `<span class="tp-act ${kind} a-rise">${text}<i class="tp-seal ${tx ? 'sealed' : ''}" data-tx="${tx || ''}"></i></span>`;
    if (!tx) slot.querySelector('.tp-seal').remove();
  };
  view.setWinTag = (i, text) => {
    seatQ(i, '.tagslot').innerHTML = `<span class="tp-act win a-rise">${text}</span>`;
  };
  view.clearTags = (keepFolds) => {
    view.seats.forEach((el) => {
      const slot = el.querySelector('.tagslot');
      if (!keepFolds || !slot.querySelector('.fold')) slot.replaceChildren();
    });
  };
  view.updateSeal = (txId, state) => {
    for (const s of stageEl.querySelectorAll(`.tp-seal[data-tx="${txId}"]`)) {
      s.className = 'tp-seal ' + (state === 'signed' ? '' : state);
      s.setAttribute('role', 'img');
      s.setAttribute('aria-label', state[0].toUpperCase() + state.slice(1));
    }
  };

  // Bets: one stack of at most five chips with the amount beside it.
  view.setBet = (i, wei) => {
    let el = view.bets[i];
    if (wei <= 0n) {
      el?.remove();
      view.bets[i] = null;
      return null;
    }
    if (!el) {
      el = h('div', 'pos tp-bet');
      el.dataset.bet = i;
      stageEl.insertBefore(el, view.dealerEl);
      view.bets[i] = el;
      pos(el, L().bets[i]);
      el.classList.toggle('rev', L().side[i] === 'r');
    }
    el.innerHTML = `${chipStack(wei)}<span class="amt">${view.fmt(wei)}</span>`;
    return el;
  };
  view.takeBet = (i) => {
    const el = view.bets[i];
    view.bets[i] = null;
    return el;
  };

  view.moveDealer = (seat) => {
    const from = view.pt(view.dealerEl);
    view.button = seat;
    pos(view.dealerEl, L().dealer[seat]);
    const to = view.pt(view.dealerEl);
    animate(view.dealerEl, [{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` }, { transform: 'none' }], { ms: 420, ease: 'cubic-bezier(0.65, 0, 0.35, 1)', fill: 'none' });
  };

  view.clearHoles = () => view.holes.forEach((box) => box.replaceChildren());
  view.addHole = (i, k, code) => {
    const el = cardEl(code);
    el.style.rotate = FAN[k];
    if (k === 1) el.style.marginLeft = i === 0 ? 'calc(var(--card-w) * -0.25)' : 'calc(var(--card-w) * -0.45)';
    view.holes[i].append(el);
    return el;
  };
  view.cardsOf = (i) => [...view.holes[i].children];

  view.clearBoard = () => {
    view.boardEl.replaceChildren(...Array.from({ length: 5 }, () => h('div', 'tp-card slot')));
    view.setHandName('');
    view.eqbarEl.replaceChildren();
  };
  view.putBoard = (k, code) => {
    const slot = view.boardEl.children[k];
    const el = cardEl(code);
    slot.replaceWith(el);
    return el;
  };
  view.allCards = () => [...stageEl.querySelectorAll('.tp-card[data-code]')];
  // One result line per pot. The lines are wider than the space beside the deck, so the idle deck steps aside while they show.
  const resultLine = (text) => {
    const el = h('div', 'rl a-rise');
    el.textContent = text;
    return el;
  };
  const syncResult = () => {
    const n = view.nameEl.children.length;
    view.nameEl.classList.toggle('multi', n > 1);
    stageEl.classList.toggle('has-result', n > 0);
    view.deckEl.style.visibility = n ? 'hidden' : '';
  };
  view.addResultLine = (text) => {
    view.nameEl.append(resultLine(text));
    syncResult();
  };
  view.setHandName = (text) => {
    view.nameEl.replaceChildren(...(text ? [resultLine(text)] : []));
    syncResult();
  };

  view.setEq = (map) => {
    view.seats.forEach((el, i) => {
      const badge = el.querySelector('.eq');
      const v = map?.[i];
      badge.hidden = v === undefined;
      if (v !== undefined) badge.textContent = `${v < 10 && v > 0 ? v.toFixed(1) : Math.round(v)}%`;
    });
    const parts = map ? Object.entries(map).filter(([, v]) => v > 0) : [];
    view.eqbarEl.replaceChildren(...parts.map(([i, v]) => {
      const seg = h('i', 'seg s' + i);
      seg.style.flexGrow = String(v);
      seg.title = `${view.names[i]} ${Math.round(v)}%`;
      return seg;
    }));
  };

  view.say = (i, text) => {
    const b = h('div', 'tp-bubble');
    b.textContent = text;
    view.seats[i].append(b);
    return b;
  };

  view.applySettings = () => {
    stageEl.classList.toggle('deck-2c', settings.deck === '2c');
    stageEl.dataset.cs = settings.cards;
    for (const f of ['teal', 'green', 'blue', 'wine', 'slate']) stageEl.classList.toggle('felt-' + f, settings.felt === f && f !== 'teal');
    view.place();
  };

  return view;
}
