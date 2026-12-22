// Motion primitives (speed modes, flights, flips, count-ups) and the hand choreography that turns
// engine events into animation (UI-DESIGN section 6). Only transform and opacity are animated.
import { TEL, equity } from './engine.mjs';
import { cardName, chipStack, paintCard } from './view.mjs';

export const SPEEDS = { off: 0, fast: 0.5, normal: 1, cinematic: 1.4 };
const REFUND_MS = 420;
const BUBBLE_MS = 2500;
const SNAP_MS = 1500;
const POT_GAP_MS = 520;
const SWEAT_MS = { off: 0, fast: 250, normal: 700, cinematic: 1100 };
const EASE = { out: 'cubic-bezier(0.22, 1, 0.36, 1)', inOut: 'cubic-bezier(0.65, 0, 0.35, 1)' };
const state = { mode: 'normal', skipping: false };
const waiters = new Set();

export const motion = {
  get mode() { return state.mode; },
  get mult() { return state.skipping ? 0 : SPEEDS[state.mode]; },
  get skipping() { return state.skipping; },
  set(mode) { if (mode in SPEEDS) state.mode = mode; },
};
export const dur = (ms) => ms * motion.mult;

// Resolves after ms (scaled by speed). A skippable wait also ends when the player clicks.
export function sleep(ms, { raw = false, skippable = true } = {}) {
  const t = raw ? ms : dur(ms);
  if (t <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const w = { resolve, skippable };
    w.timer = setTimeout(() => { waiters.delete(w); resolve(); }, t);
    waiters.add(w);
  });
}

// A click or key press ends the running sequence at once (motion rule 2).
export function skipSequence() {
  state.skipping = true;
  for (const w of [...waiters]) if (w.skippable) { clearTimeout(w.timer); waiters.delete(w); w.resolve(); }
  for (const a of document.getAnimations()) {
    if (a.effect?.getComputedTiming().endTime !== Infinity) { try { a.finish(); } catch { /* already finished */ } }
  }
}
export const endSequence = () => { state.skipping = false; };

export function animate(el, frames, opts) {
  const ms = dur(opts.ms);
  if (ms <= 0 && !(opts.delay > 0 && motion.mult > 0)) return Promise.resolve();
  const a = el.animate(frames, { duration: ms, delay: dur(opts.delay || 0), easing: opts.ease || EASE.out, fill: opts.fill || 'backwards' });
  return a.finished.catch(() => {});
}

// Move el from point `from` to where it sits now. Optional arc, spin and scale.
export function fly(el, from, to, { ms, delay = 0, rot = 0, scale = 1, arc = 0, ease = EASE.out, fill = 'backwards' }) {
  const dx = from.x - to.x;
  const dy = from.y - to.y;
  const start = `translate(${dx}px, ${dy}px) rotate(${rot}deg) scale(${scale})`;
  const frames = arc
    ? [{ transform: start, opacity: 0 }, { transform: `translate(${dx / 2}px, ${dy / 2 - arc}px) rotate(${rot / 2}deg) scale(${(1 + scale) / 2})`, opacity: 1, offset: 0.5 }, { transform: 'none', opacity: 1 }]
    : [{ transform: start, opacity: 0.2 }, { transform: 'none', opacity: 1 }];
  return animate(el, frames, { ms, delay, ease, fill });
}

export async function flip(el, code, ms) {
  if (dur(ms) <= 0) { paintCard(el, code); return; }
  const half = dur(ms / 2);
  const closing = el.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: half, easing: 'ease-in', fill: 'forwards' });
  await closing.finished.catch(() => {});
  paintCard(el, code);
  const opening = el.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: dur(ms / 2), easing: 'ease-out' });
  closing.cancel();
  await opening.finished.catch(() => {});
}

export function countUp(from, to, ms, set) {
  const total = dur(ms);
  if (total <= 0 || from === to) { set(to); return Promise.resolve(); }
  return new Promise((resolve) => {
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / total);
      const eased = 1 - (1 - p) ** 3;
      set(p >= 1 ? to : from + ((to - from) * BigInt(Math.round(eased * 1000))) / 1000n);
      if (p >= 1) resolve(); else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const NEEDS_ARTICLE = /^(Pair of|Flush|Straight|Full house|Royal flush)/;
const handPhrase = (n) => (NEEDS_ARTICLE.test(n) ? 'a ' : '') + n[0].toLowerCase() + n.slice(1);
const joinNames = (codes) => codes.map(cardName).join(', ').toLowerCase();

// deps: { view, sound, chain, bb, announce, onEvent }. Call reset() at the start of every hand.
export function createChoreo({ view, sound, chain, announce, onEvent }) {
  const vm = { stacks: [], shown: [], bets: [], pot: 0n, board: [], runout: false, ranks: null, bb: 100n * TEL, hole: [], pots: [], paid: 0, snap: new Set() };
  const name = (i) => view.names[i];
  const bbOf = (wei) => Number((wei * 10n) / vm.bb) / 10;
  const stageEl = { append: (el) => view.deckEl.parentElement.append(el) };
  const fromSeat = (i) => view.seatPoint(i);
  // The big pot number is everything in the middle plus every bet still in front of a player.
  const potTotal = () => vm.bets.reduce((a, b) => a + b, vm.pot);
  const potName = (k, n) => (k === 0 ? 'Main' : n === 2 ? 'Side' : `Side ${k}`);
  // Chips under the total, one per unpaid pot. Bets still in front join the top pot, so the chips always add up to the total.
  function displayPots() {
    if (vm.pots.length < 2) return [];
    const rest = vm.pots.slice(vm.paid).map((p) => ({ label: p.label, wei: p.amount }));
    const inFront = vm.bets.reduce((a, b) => a + b, 0n);
    if (rest.length && inFront > 0n) rest[rest.length - 1].wei += inFront;
    return rest;
  }
  const syncPot = () => {
    view.setPot(potTotal());
    view.setPots(displayPots());
  };
  // Counting animations pass through fractions; only the final value may show decimals.
  const whole = (v, end) => (v === end ? v : v - (v % TEL));

  function setStack(i, wei, ms = 0) {
    const from = vm.stacks[i];
    vm.stacks[i] = wei;
    if (!ms) { view.setStack(i, wei); return Promise.resolve(); }
    return countUp(from, wei, ms, (v) => view.setStack(i, whole(v, wei)));
  }

  function tx(label, seat, opts) {
    return chain.add(label, { mine: seat === 0, ...opts });
  }

  function chipFlight(wei, from, to, ms, delay = 0) {
    const el = document.createElement('div');
    el.className = 'pos tp-bet flying';
    el.innerHTML = chipStack(wei);
    el.style.left = to.x + 'px';
    el.style.top = to.y + 'px';
    stageEl.append(el);
    const done = fly(el, from, to, { ms, delay, arc: 36, ease: EASE.inOut, fill: 'both' });
    return done.then(() => el.remove());
  }

  // One line for the felt under the pot, for every way a hand can end.
  function resultLine(ev, won, handName) {
    const seats = [...won.keys()];
    const wins = (s) => `${s === 0 ? 'You win' : `${name(s)} wins`} ${view.fmt(won.get(s))}`;
    const withHand = handName ? ` with ${handPhrase(handName)}` : '';
    if (seats.length === 1) return `${wins(seats[0])}${withHand}`;
    if (ev.pots.length > 1) return seats.map(wins).join(', ');
    const who = seats.map((s) => (s === 0 ? 'You' : name(s))).join(' and ');
    const total = ev.pots[0].winners.reduce((a, w) => a + w.amount, 0n);
    return `${who} split ${view.fmt(total)}${withHand}`;
  }

  // "Main pot: Sven wins 3,000 with a flush". A split names every winner and gives the pot's total.
  function potLine(pot, k, count) {
    const label = k === 0 ? 'Main pot' : count === 2 ? 'Side pot' : `Side pot ${k}`;
    const withHand = vm.ranks && pot.handName ? ` with ${handPhrase(pot.handName)}` : '';
    const who = (s) => (s === 0 ? 'You' : name(s));
    if (pot.winners.length === 1) {
      const [w] = pot.winners;
      return `${label}: ${w.seat === 0 ? 'You win' : `${name(w.seat)} wins`} ${view.fmt(w.amount)}${withHand}`;
    }
    const total = pot.winners.reduce((a, w) => a + w.amount, 0n);
    return `${label}: ${pot.winners.map((w) => who(w.seat)).join(' and ')} split ${view.fmt(total)}${withHand}`;
  }

  // With side pots the contract settles one pot at a time: chips fly, a result line appears, the pot chip goes.
  async function awardPotByPot(ev, big) {
    const potPt = view.point('pot');
    const cumulative = new Map();
    let heroPaid = false;
    for (let k = 0; k < ev.pots.length; k++) {
      const pot = ev.pots[k];
      pot.winners.forEach((w, n) => chipFlight(w.amount, potPt, fromSeat(w.seat), 520, n * 50));
      sound.pot(big, 0);
      await sleep(520 + pot.winners.length * 50);
      const from = vm.pot;
      vm.pot -= pot.amount;
      vm.paid = k + 1;
      view.setPots(displayPots());
      const target = vm.pot;
      countUp(from, target, 300, (v) => view.setPot(whole(v, target)));
      for (const w of pot.winners) {
        view.setWinner(w.seat, true);
        cumulative.set(w.seat, (cumulative.get(w.seat) || 0n) + w.amount);
        view.setWinTag(w.seat, `+${view.fmt(cumulative.get(w.seat))}`);
      }
      if (!heroPaid && pot.winners.some((w) => w.seat === 0)) { heroPaid = true; sound.win(); }
      const line = potLine(pot, k, ev.pots.length);
      view.addResultLine(line);
      announce(`${line}.`);
      await Promise.all(pot.winners.map((w) => setStack(w.seat, vm.stacks[w.seat] + w.amount, 600)));
      if (k < ev.pots.length - 1) await sleep(POT_GAP_MS);
    }
  }

  async function revealSeat(i, hole, gap) {
    const cards = view.cardsOf(i);
    vm.shown[i] = true;
    await Promise.all(cards.map((el, k) => (el.dataset.code ? null : flip(el, hole[k], 220))));
    await sleep(gap);
  }

  function muck(i) {
    const to = view.point('deck');
    for (const el of view.cardsOf(i)) {
      const p = view.pt(el);
      animate(el, [{ transform: 'none', opacity: 1 }, { transform: `translate(${to.x - p.x}px, ${to.y - p.y}px) rotate(24deg) scale(0.7)`, opacity: 0 }], { ms: 200, ease: EASE.inOut, fill: 'forwards' }).then(() => el.remove());
      if (motion.mult === 0) el.remove();
    }
  }

  async function showEquity() {
    const holes = {};
    vm.hole.forEach((h, i) => { if (h && vm.shown[i] && !view.seats[i].classList.contains('is-folded')) holes[i] = h; });
    if (Object.keys(holes).length < 2) return;
    await sleep(0, { raw: true });
    const map = equity(holes, vm.board);
    if (!vm.firstEquity) vm.firstEquity = map;
    view.setEq(map);
  }

  const handlers = {
    handStart(ev) {
      view.moveDealer(ev.button);
      announce(`Hand ${vm.handNo}. ${name(ev.button)} has the dealer button.`);
    },

    async blind(ev) {
      setStack(ev.seat, ev.stackAfter);
      vm.bets[ev.seat] = ev.amount;
      syncPot();
      fly(view.setBet(ev.seat, ev.amount), fromSeat(ev.seat), view.betSpot(ev.seat), { ms: 280 });
      sound.chips(bbOf(ev.amount), view.pan(ev.seat));
      tx(`${name(ev.seat)} posts the ${ev.kind === 'sb' ? 'small' : 'big'} blind ${view.fmt(ev.amount)}`, ev.seat);
      await sleep(150);
    },

    async deal(ev, hand) {
      tx('Cards dealt from the committed deck', null);
      vm.hole = hand.hole.map((h) => (h ? h.slice() : null));
      const deck = view.point('deck');
      const done = ev.order.map(({ seat, cardIndex }, k) => {
        const el = view.addHole(seat, cardIndex, null);
        const landed = fly(el, deck, view.pt(el), { ms: 240, delay: k * 70, rot: -14 + Math.random() * 28, scale: 0.7, arc: 22 });
        if (motion.mult > 0) setTimeout(() => sound.card(view.pan(seat)), dur(k * 70));
        return seat === 0 ? landed.then(() => flip(el, vm.hole[0][cardIndex], 220)) : landed;
      });
      await Promise.all(done);
      for (const el of view.cardsOf(0)) animate(el, [{ transform: 'none' }, { transform: 'translateY(-10px)' }, { transform: 'none' }], { ms: 300, fill: 'none' });
      if (vm.hole[0]) announce(`You are dealt ${joinNames(vm.hole[0])}.`);
    },

    async action(ev) {
      const i = ev.seat;
      const who = name(i);
      const verb = ev.kind === 'bet' ? 'bets' : ev.kind === 'raise' ? 'raises to' : 'calls';
      let t = null;
      if (ev.action === 'fold') {
        t = tx(`${who} folds`, i);
        view.setTag(i, 'fold', 'Fold', t.id);
        view.setFolded(i, true);
        sound.fold(view.pan(i));
        muck(i);
        announce(`${who} folds.`);
      } else if (ev.action === 'check') {
        t = tx(`${who} checks`, i);
        view.setTag(i, 'check', 'Check', t.id);
        sound.check(view.pan(i));
        const plate = view.seats[i].querySelector('.tp-plate');
        animate(plate, [{ transform: 'none' }, { transform: 'translateY(3px)' }, { transform: 'none' }, { transform: 'translateY(3px)' }, { transform: 'none' }], { ms: 240, fill: 'none' });
        announce(`${who} checks.`);
      } else {
        const allin = ev.action === 'allin';
        const kind = allin ? 'allin' : ev.action === 'call' ? 'call' : 'raise';
        const label = allin ? `${who} goes all-in for ${view.fmt(ev.to)}` : `${who} ${verb} ${view.fmt(ev.to)}`;
        t = tx(label, i);
        const word = allin ? 'All-in' : ev.action === 'call' ? 'Call' : ev.action === 'bet' ? 'Bet' : 'Raise';
        view.setTag(i, kind, `${word} ${view.fmt(ev.to)}`, t.id);
        vm.bets[i] = ev.to;
        syncPot();
        const spot = view.betSpot(i);
        fly(view.setBet(i, ev.to), fromSeat(i), spot, { ms: 280 });
        sound.chips(bbOf(ev.amount), view.pan(i));
        setStack(i, ev.stackAfter, 280);
        announce(`${who} ${allin ? 'is all-in for' : verb} ${view.fmt(ev.to)}.`);
      }
      view.updateSeal(t.id, t.state);
      if (vm.snap.delete(i) && motion.mult > 0) {
        const marker = view.markSnap(i);
        if (marker) animate(marker, [{ opacity: 1 }, { opacity: 1, offset: 0.65 }, { opacity: 0 }], { ms: SNAP_MS, ease: 'linear', fill: 'forwards' }).then(() => marker.remove());
      }
      onEvent?.(ev);
      await sleep(ev.action === 'fold' ? 200 : ev.action === 'check' ? 120 : 280);
    },

    async refund(ev) {
      vm.bets[ev.seat] -= ev.amount;
      const left = vm.bets[ev.seat];
      const spot = view.betSpot(ev.seat);
      view.setBet(ev.seat, left);
      syncPot();
      sound.chips(bbOf(ev.amount), view.pan(ev.seat));
      chipFlight(ev.amount, spot, fromSeat(ev.seat), REFUND_MS);
      await setStack(ev.seat, vm.stacks[ev.seat] + ev.amount, REFUND_MS);
      await sleep(REFUND_MS / 2);
    },

    async streetEnd(ev) {
      const pot = view.point('pot');
      let n = 0;
      for (let i = 0; i < vm.bets.length; i++) {
        const el = view.takeBet(i);
        if (!el) continue;
        const from = view.pt(el);
        animate(el, [{ transform: 'none', opacity: 1 }, { transform: `translate(${pot.x - from.x}px, ${pot.y - from.y}px)`, opacity: 0.4 }], { ms: 360, delay: n * 40, ease: EASE.inOut, fill: 'forwards' }).then(() => el.remove());
        if (motion.mult === 0) el.remove();
        n++;
      }
      if (n) sound.chips(2, 0);
      vm.bets = vm.bets.map(() => 0n);
      view.clearTags(true);
      vm.pot = ev.pots.reduce((s, p) => s + p.amount, 0n);
      vm.pots = ev.pots.map((p, k) => ({ label: potName(k, ev.pots.length), amount: p.amount }));
      vm.paid = 0;
      syncPot();
      await sleep(360 + n * 40);
    },

    async street(ev) {
      const first = vm.board.length;
      vm.board = ev.board.slice();
      tx(`${cap(ev.street)} dealt`, null);
      const deck = view.point('deck');
      const slotEls = ev.cards.map((code, k) => view.putBoard(first + k, null));
      const sweat = vm.runout;
      ev.cards.forEach(() => sound.card(0));
      const landing = slotEls.map((el) => fly(el, deck, view.pt(el), { ms: ev.street === 'flop' ? 600 : 300, rot: -8, scale: 0.8 }));
      await Promise.all(landing);
      if (sweat) await sleep(SWEAT_MS[motion.mode] / (motion.mult || 1) || 0, { raw: false });
      await Promise.all(slotEls.map(async (el, k) => {
        await sleep(k * 90);
        await flip(el, ev.cards[k], sweat ? 300 : 260);
      }));
      announce(`${cap(ev.street)}: ${joinNames(ev.cards)}.`);
      if (vm.runout) await showEquity();
      onEvent?.(ev);
    },

    async allInShowdown(ev) {
      vm.runout = true;
      tx('All-in: hands turned face up', null);
      animate(view.dimEl, [{ opacity: 0 }, { opacity: 1 }], { ms: 300, ease: EASE.inOut });
      view.dimEl.classList.add('on');
      for (const [seat, hole] of Object.entries(ev.reveals)) if (Number(seat) !== 0) await revealSeat(Number(seat), hole, 120);
      announce('All-in. Hands are face up.');
      await showEquity();
      await sleep(300);
    },

    async showdown(ev) {
      vm.ranks = ev.ranks;
      for (const [seat, hole] of Object.entries(ev.reveals)) if (!vm.shown[seat] && Number(seat) !== 0) await revealSeat(Number(seat), hole, 120);
    },

    async payout(ev) {
      const won = new Map();
      for (const pot of ev.pots) for (const w of pot.winners) won.set(w.seat, (won.get(w.seat) || 0n) + w.amount);
      const potTotal = ev.pots.reduce((s, p) => s + p.amount, 0n);
      const big = potTotal >= 100n * vm.bb;
      const lead = ev.pots[0];
      if (vm.ranks) {
        const keep = new Set();
        for (const pot of ev.pots) for (const w of pot.winners) vm.ranks[w.seat].best5.forEach((c) => keep.add(c));
        const winnerSeats = new Set(won.keys());
        for (const el of view.allCards()) {
          const owner = el.parentElement === view.boardEl ? -1 : view.holes.findIndex((box) => box === el.parentElement);
          const live = owner === -1 || winnerSeats.has(owner);
          if (keep.has(el.dataset.code) && live) { animate(el, [{ transform: 'none' }, { transform: 'translateY(-8px)' }], { ms: 180, fill: 'none' }); el.classList.add('win'); } else el.classList.add('dim');
        }
        await sleep(180);
      }
      if (big) {
        animate(view.warmEl, [{ opacity: 0 }, { opacity: 0.6 }, { opacity: 0 }], { ms: 800, ease: EASE.inOut, fill: 'none' });
        await sleep(800);
      }
      if (ev.pots.length > 1) await awardPotByPot(ev, big);
      else {
        const potPt = view.point('pot');
        let n = 0;
        for (const [seat, amount] of won) {
          chipFlight(amount, potPt, fromSeat(seat), 520, n * 50);
          n++;
        }
        sound.pot(big, 0);
        await sleep(520 + n * 50);
        for (const seat of won.keys()) view.setWinner(seat, true);
        if (won.has(0)) sound.win();
        const line = resultLine(ev, won, vm.ranks && lead.handName);
        view.setHandName(line);
        announce(`${line}.`);
        for (const [seat, amount] of won) view.setWinTag(seat, `+${view.fmt(amount)}`);
        const potFrom = vm.pot;
        vm.pot = 0n;
        countUp(potFrom, 0n, 300, (v) => view.setPot(whole(v, 0n)));
        await Promise.all([...won].map(([seat, amount]) => setStack(seat, vm.stacks[seat] + amount, 600)));
      }
      tx('Hand settled by the contract', null, { settle: true });
      vm.won = won;
    },

    async handEnd(ev) {
      for (const [seat, stack] of Object.entries(ev.stacks)) setStack(Number(seat), stack);
      view.dimEl.classList.remove('on');
      animate(view.dimEl, [{ opacity: 1 }, { opacity: 0 }], { ms: 400, fill: 'none' });
    },
  };

  return {
    vm,
    potTotal,
    syncPot,
    reset(stacks, handNo, bb) {
      vm.stacks = stacks.slice();
      vm.shown = stacks.map(() => false);
      vm.bets = stacks.map(() => 0n);
      vm.pot = 0n;
      vm.board = [];
      vm.runout = false;
      vm.ranks = null;
      vm.won = null;
      vm.firstEquity = null;
      vm.pots = [];
      vm.paid = 0;
      vm.snap.clear();
      vm.bb = bb;
      vm.handNo = handNo;
      view.setBlind(bb);
      view.setPots([]);
    },
    markSnap(seat) { vm.snap.add(seat); },
    async play(events, hand) {
      for (const ev of events) await handlers[ev.type]?.(ev, hand);
    },
    say(seat, text, ms = BUBBLE_MS) {
      const b = view.say(seat, text);
      animate(b, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { ms: 160 });
      setTimeout(() => {
        animate(b, [{ opacity: 1 }, { opacity: 0 }], { ms: 300, fill: 'forwards' }).then(() => b.remove());
      }, ms);
    },
    // The seed ritual: one brass dot per seat lands on the deck, 40 ms apart, then the deck squares up.
    async cut(seats, hashShort) {
      const deck = view.point('deck');
      const dots = seats.map((i, k) => {
        const el = document.createElement('i');
        el.className = 'pos cutdot';
        el.style.left = deck.x + 'px';
        el.style.top = deck.y + 'px';
        stageEl.append(el);
        return fly(el, fromSeat(i), deck, { ms: 360, delay: k * 40, ease: EASE.out, fill: 'both' }).then(() => el.remove());
      });
      view.commitEl.textContent = `commit ${hashShort}`;
      animate(view.commitEl, [{ opacity: 0 }, { opacity: 1 }], { ms: 200, delay: 300, fill: 'backwards' });
      animate(view.deckEl, [{ transform: 'rotate(0)' }, { transform: 'rotate(-4deg)' }, { transform: 'rotate(0)' }], { ms: 220, delay: 330, fill: 'none' });
      await Promise.all(dots);
      await sleep(180);
    },
  };
}
