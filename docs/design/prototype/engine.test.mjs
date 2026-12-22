// Self-test for engine.mjs. Run: node docs/design/prototype/engine.test.mjs
import assert from 'node:assert/strict';
import {
  TEL,
  formatTel,
  makeDeck,
  deriveDeck,
  sha256Hex,
  randomSeedHex,
  evaluate,
  createTable,
  sit,
  standUp,
  addChips,
  startHand,
  legalActions,
  act,
  potsOf,
  equity,
} from './engine.mjs';

const BB = 2n * TEL;
let checks = 0;
const ok = (cond, msg) => {
  checks++;
  assert.ok(cond, msg);
};
const eq = (actual, expected, msg) => {
  checks++;
  assert.deepStrictEqual(actual, expected, msg);
};
const throws = (fn, msg) => {
  checks++;
  assert.throws(fn, undefined, msg);
};

let failed = false;
async function group(name, fn) {
  const before = checks;
  try {
    await fn();
    console.log('ok   ' + name + ' (' + (checks - before) + ' checks)');
  } catch (err) {
    failed = true;
    console.log('FAIL ' + name);
    console.log(err && err.stack ? err.stack : String(err));
  }
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mkTable(stacks, opts = {}) {
  const t = createTable({
    seats: stacks.length,
    smallBlind: opts.sb ?? TEL,
    bigBlind: opts.bb ?? BB,
    rakeBps: opts.rakeBps ?? 500,
    rakeCapBB: 3n,
  });
  stacks.forEach((st, i) => sit(t, i, { id: 'p' + i, name: 'P' + i, stack: st }));
  return t;
}

// order = seats in dealing order, holes = seat -> [c1, c2], board = 5 cards.
function rigDeck(order, holes, board) {
  const front = [];
  for (const c of [0, 1]) for (const s of order) front.push(holes[s][c]);
  front.push(...board);
  return [...front, ...makeDeck().filter((c) => !front.includes(c))];
}

function step(hand, seat, type, amount) {
  return act(hand, { seat, type, amount });
}

function playPassive(hand) {
  const out = [];
  while (!hand.finished) {
    const la = legalActions(hand);
    out.push(...step(hand, la.seat, la.canCheck ? 'check' : 'call'));
  }
  return out;
}

const types = (events) => events.map((e) => e.type);
const sumStacks = (t) => t.seats.reduce((s, p) => s + (p ? p.stack : 0n), 0n);

// ------------------------------------------------------------------ groups

await group('formatTel', () => {
  eq(formatTel(1450n * TEL), '1,450');
  eq(formatTel((12n * TEL) / 10n), '1.2');
  eq(formatTel(0n), '0');
  eq(formatTel(1n), '0');
  eq(formatTel(TEL / 3n), '0.33');
  eq(formatTel(1234567n * TEL), '1,234,567');
  eq(formatTel((1234567n * TEL * 3n) / 2n), '1,851,850.5');
  eq(formatTel((5n * TEL) / 1000n, 3), '0.005');
  eq(formatTel((5n * TEL) / 2n, 0), '2');
  eq(formatTel((-3n * TEL) / 2n), '-1.5');
  throws(() => formatTel(1.5));
});

await group('hand-rank vectors', () => {
  const vectors = [
    ['As Kd 9h 7c 5s', 'Ad Kh 9c 7s 4d', 1, 'high card kicker'],
    ['Ah Ad 3c 4d 9s', 'Ks Qd Jc 9h 8d', 1, 'pair beats high card'],
    ['Ks Kd As 8c 3d', 'Kh Kc Ad 7c 6d', 1, 'pair kickers'],
    ['As Ad 9c 9d 3s', 'Ks Kd Qh Jc 2s', 1, 'two pair beats pair'],
    ['As Ad 9c 9d Ks', 'Ah Ac 9h 9s Qd', 1, 'two pair kicker'],
    ['Ks Kd 8c 8d 2s', 'Kh Kc 7h 7s Ad', 1, 'two pair second pair'],
    ['7s 7d 7c Kd 2s', 'As Ad Kh Kc Qd', 1, 'trips beat two pair'],
    ['5s 6d 7c 8h 9s', 'As Ad Ac Kd Qs', 1, 'straight beats trips'],
    ['6s 5d 4c 3h 2s', 'As 2d 3c 4h 5s', 1, 'six-high straight beats the wheel'],
    ['As 2d 3c 4h 5s', 'Ks Kd Kc 9d 2c', 1, 'wheel beats trips'],
    ['As Ks 9s 5s 2s', 'Th Jc Qd Kc Ah', 1, 'flush beats straight'],
    ['As Ks 9s 5s 2s', 'Ad Kd 9d 5d 3d', -1, 'flush last kicker'],
    ['Ks Kd Kc 4h 4s', 'As Js 9s 5s 2s', 1, 'full house beats flush'],
    ['Ks Kd Kc 4h 4s', 'Qs Qd Qc Ah As', 1, 'full house trips rank'],
    ['Ks Kd Kc 4h 4s', 'Kh Kd Kc 3h 3s', 1, 'full house pair rank'],
    ['2s 2d 2c 2h 3s', 'As Ad Ac Kd Ks', 1, 'quads beat full house'],
    ['9s 9d 9c 9h As', '9s 9d 9c 9h Ks', 1, 'quads kicker'],
    ['5h 6h 7h 8h 9h', 'As Ad Ac Ah Ks', 1, 'straight flush beats quads'],
    ['Ah Kh Qh Jh Th', '9h Kh Qh Jh Th', 1, 'royal beats king-high straight flush'],
    ['2c 3d Ah Kd Qc Jh Ts', '4c 5d Ah Kd Qc Jh Ts', 0, 'board plays tie'],
    ['Ah Ad Kc Kd 2h 2s 9c', 'Kh Ks Kc Kd 2h 2s 9c', -1, 'seven cards: quads beat best two pair'],
    ['As Kd Qh Jc 9s', 'Ad Kh Qs Jd 9c', 0, 'identical ranks tie across suits'],
    ['As Ks Qs Js 9s 2s 3d', 'Ad Kd Qd Jd 8d 2c 3h', 1, 'seven-card flush kicker'],
    ['Ah 2h 3h 4h 5h', 'Ad Kd Qd Jd 9d', 1, 'wheel straight flush beats flush'],
    ['Ah 2h 3h 4h 5h', '6c 2c 3c 4c 5c', -1, 'six-high straight flush beats wheel flush'],
    ['Ah Ad Ac 2d 2s', 'Kh Kd Kc Qd Qs', 1, 'aces full beats kings full'],
  ];
  ok(vectors.length >= 20);
  for (const [a, b, want, label] of vectors) {
    const sa = evaluate(a.split(' ')).score;
    const sb = evaluate(b.split(' ')).score;
    eq(Math.sign(sa - sb), want, label);
  }

  const names = [
    ['Ks Kd Kc 4h 4s', 'Full house, kings full of fours', 6],
    ['5s 4d 3c 2h As', 'Straight, five high', 4],
    ['As Ad 9c 9d 3s', 'Two pair, aces and nines', 2],
    ['As Ks 9s 5s 2s', 'Flush, ace high', 5],
    ['Ah Kh Qh Jh Th', 'Royal flush', 8],
    ['9s 9d 9c 9h As', 'Four of a kind, nines', 7],
    ['5h 6h 7h 8h 9h', 'Straight flush, nine high', 8],
    ['Ah Ad 3c 4d 9s', 'Pair of aces', 1],
    ['7s 7d 7c Kd 2s', 'Three of a kind, sevens', 3],
    ['As Kd 9h 7c 5s', 'High card, ace', 0],
    ['6s 6d 6c 6h 2s', 'Four of a kind, sixes', 7],
  ];
  for (const [cards, name, category] of names) {
    const ev = evaluate(cards.split(' '));
    eq(ev.name, name);
    eq(ev.category, category);
  }
  eq(evaluate('5s 4d 3c 2h As'.split(' ')).best5, ['5s', '4d', '3c', '2h', 'As']);
  eq(evaluate('As 2d 3c 4h 5s'.split(' ')).best5, ['5s', '4h', '3c', '2d', 'As']);
  eq(evaluate('2c 3d Ah Kd Qc Jh Ts'.split(' ')).best5, ['Ah', 'Kd', 'Qc', 'Jh', 'Ts']);
  eq(evaluate('Ks Kd Kc 4h 4s'.split(' ')).best5.slice(0, 3).sort(), ['Kc', 'Kd', 'Ks']);
  throws(() => evaluate(['As', 'Kd']));
  throws(() => evaluate(['As', 'As', 'Kd', 'Qh', 'Jc']));
});

await group('deriveDeck and hashing', async () => {
  const server = 'aa'.repeat(32);
  const p1 = 'bb'.repeat(32);
  const p2 = 'cc'.repeat(32);
  const d1 = await deriveDeck(server, [p1, p2]);
  const d2 = await deriveDeck(server, [p1, p2]);
  const d3 = await deriveDeck(server, [p1, 'cd'.repeat(32)]);
  eq(d1, d2, 'same seeds, same deck');
  ok(JSON.stringify(d1) !== JSON.stringify(d3), 'different player seed, different deck');
  eq(d1.length, 52);
  eq(new Set(d1).size, 52);
  eq([...d1].sort(), makeDeck().sort(), 'result is a permutation of the 52 cards');
  ok(JSON.stringify(d1) !== JSON.stringify(makeDeck()), 'deck is shuffled');
  eq(makeDeck().length, 52);
  eq(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const seed = randomSeedHex();
  ok(/^[0-9a-f]{64}$/.test(seed));
  ok(seed !== randomSeedHex());
  eq((await deriveDeck(server)).length, 52, 'no player seeds is allowed');
  await assert.rejects(deriveDeck('zz', []));
  checks++;
});

await group('heads-up blinds and action order', () => {
  const t = mkTable([100n * TEL, 100n * TEL]);
  const deck = rigDeck([1, 0], { 0: ['As', 'Kd'], 1: ['2c', '7h'] }, ['Qs', 'Jd', '3h', '9c', '4d']);
  const { hand, events } = startHand(t, deck, 1);
  eq(events[0], { type: 'handStart', handId: 1, button: 0, sbSeat: 0, bbSeat: 1, seats: [0, 1] });
  eq(events[1].type, 'blind');
  eq([events[1].seat, events[1].amount, events[1].kind], [0, TEL, 'sb']);
  eq([events[2].seat, events[2].amount, events[2].kind], [1, BB, 'bb']);
  eq(events[3].order, [
    { seat: 1, cardIndex: 0 },
    { seat: 0, cardIndex: 0 },
    { seat: 1, cardIndex: 1 },
    { seat: 0, cardIndex: 1 },
  ]);
  eq(hand.hole[0], ['As', 'Kd']);
  eq(hand.hole[1], ['2c', '7h']);
  eq(hand.toAct, 0, 'button (small blind) acts first preflop');
  const la = legalActions(hand);
  eq([la.seat, la.canCheck, la.callAmount, la.canRaise, la.minRaiseTo, la.maxRaiseTo, la.pot], [0, false, TEL, true, 2n * BB, 100n * TEL, 3n * TEL]);
  const e1 = step(hand, 0, 'call');
  eq(e1[0].amount, TEL);
  eq(e1[0].to, BB);
  eq(hand.toAct, 1);
  eq(legalActions(hand).canCheck, true);
  const e2 = step(hand, 1, 'check');
  eq(types(e2), ['action', 'streetEnd', 'street']);
  eq(e2[2].cards, ['Qs', 'Jd', '3h']);
  eq(hand.street, 'flop');
  eq(hand.toAct, 1, 'big blind acts first postflop');
  playPassive(hand);
  ok(hand.finished);
  const second = startHand(t, makeDeck(), 2);
  eq([second.hand.button, second.hand.sbSeat, second.hand.bbSeat], [1, 1, 0], 'button moves, still button = small blind');

  const t3 = mkTable([100n * TEL, 100n * TEL, 100n * TEL]);
  const h3 = startHand(t3, makeDeck(), 1).hand;
  eq([h3.button, h3.sbSeat, h3.bbSeat, h3.toAct], [0, 1, 2, 0]);
  step(h3, 0, 'call');
  step(h3, 1, 'call');
  step(h3, 2, 'check');
  eq([h3.street, h3.toAct], ['flop', 1]);

  throws(() => step(h3, 0, 'check'), 'out of turn');
  throws(() => step(h3, 1, 'raise', 1n), 'below min raise');
  throws(() => step(h3, 1, 'raise', 1000n * TEL), 'above stack');
  throws(() => step(h3, 1, 'call'), 'nothing to call');
  throws(() => step(h3, 1, 'dance'), 'unknown type');
  const tt = mkTable([10n * TEL, 10n * TEL]);
  startHand(tt, makeDeck(), 1);
  throws(() => addChips(tt, 0, TEL), 'no add chips mid-hand');
  throws(() => standUp(tt, 0), 'no stand up mid-hand');
  throws(() => startHand(tt, makeDeck(), 2), 'hand already running');
});

await group('side pots: three-way all-in 50/150/400 BB', () => {
  const t = mkTable([50n * BB, 150n * BB, 400n * BB]);
  const deck = rigDeck([1, 2, 0], { 0: ['As', 'Ad'], 1: ['Kc', 'Kd'], 2: ['7h', '2c'] }, ['9s', '8d', '3c', '4h', 'Jd']);
  const { hand } = startHand(t, deck, 1);
  eq(hand.toAct, 0);
  const all = [];
  all.push(...step(hand, 0, 'raise', 50n * BB));
  eq(all[0].action, 'allin');
  all.push(...step(hand, 1, 'raise', 150n * BB));
  eq(legalActions(hand).canRaise, false, 'only one seat can still act, so no raise');
  eq(legalActions(hand).callAmount, 150n * BB - BB);
  all.push(...step(hand, 2, 'call'));
  eq(
    types(all),
    ['action', 'action', 'action', 'streetEnd', 'allInShowdown', 'street', 'street', 'street', 'showdown', 'payout', 'handEnd'],
  );
  const pots = all.find((e) => e.type === 'streetEnd').pots;
  eq(pots, [
    { amount: 150n * BB, eligible: [0, 1, 2] },
    { amount: 200n * BB, eligible: [1, 2] },
  ]);
  eq(all.find((e) => e.type === 'allInShowdown').reveals, { 0: ['As', 'Ad'], 1: ['Kc', 'Kd'], 2: ['7h', '2c'] });
  const payout = all.find((e) => e.type === 'payout');
  eq(payout.rakeTotal, 3n * BB);
  eq(payout.pots[0].winners, [{ seat: 0, amount: 150n * BB - 3n * BB }]);
  eq(payout.pots[1].winners, [{ seat: 1, amount: 200n * BB }]);
  eq(payout.pots[1].rake, 0n);
  eq(all.find((e) => e.type === 'handEnd').stacks, { 0: 147n * BB, 1: 200n * BB, 2: 250n * BB });
  eq(sumStacks(t) + payout.rakeTotal, 600n * BB);
});

await group('side pots: folded player dead money', () => {
  const t = mkTable([200n * TEL, 200n * TEL, 200n * TEL]);
  const deck = rigDeck([1, 2, 0], { 0: ['As', 'Ah'], 1: ['2c', '3d'], 2: ['Kd', 'Kc'] }, ['7s', '8h', '9c', '2d', '5h']);
  const { hand } = startHand(t, deck, 1);
  step(hand, 0, 'raise', 12n * TEL);
  step(hand, 1, 'fold');
  const e = step(hand, 2, 'call');
  eq(e.find((x) => x.type === 'streetEnd').pots, [{ amount: 25n * TEL, eligible: [0, 2] }]);
  eq(potsOf(hand), [{ amount: 25n * TEL, eligible: [0, 2] }]);
  eq(hand.toAct, 2, 'folded small blind is skipped postflop');
  const rest = [...step(hand, 2, 'raise', 188n * TEL), ...step(hand, 0, 'call')];
  eq(rest.find((x) => x.type === 'payout').pots[0].winners, [{ seat: 0, amount: 395n * TEL }]);
  eq(rest.find((x) => x.type === 'payout').rakeTotal, 6n * TEL);
  eq(rest.at(-1).stacks, { 0: 395n * TEL, 1: 199n * TEL, 2: 0n });
  eq(sumStacks(t) + 6n * TEL, 600n * TEL);
});

await group('side pots: short all-in does not reopen betting', () => {
  const t = mkTable([200n * TEL, 200n * TEL, 12n * TEL]);
  const { hand } = startHand(t, makeDeck(), 1);
  step(hand, 0, 'raise', 10n * TEL);
  step(hand, 1, 'call');
  const sh = step(hand, 2, 'raise', 12n * TEL);
  eq(sh[0].action, 'allin');
  let la = legalActions(hand);
  eq([la.seat, la.callAmount, la.canRaise], [0, 2n * TEL, false]);
  throws(() => step(hand, 0, 'raise', 100n * TEL), 'raise refused after a short all-in');
  step(hand, 0, 'call');
  la = legalActions(hand);
  eq([la.seat, la.callAmount, la.canRaise], [1, 2n * TEL, false]);
  step(hand, 1, 'call');
  eq(hand.street, 'flop');
  eq(potsOf(hand), [{ amount: 36n * TEL, eligible: [0, 1, 2] }]);
  playPassive(hand);
  eq(sumStacks(t) + hand.rakeTotal, 412n * TEL);

  // A full raise by the same short stack does reopen the betting.
  const t2 = mkTable([200n * TEL, 200n * TEL, 22n * TEL]);
  const h2 = startHand(t2, makeDeck(), 1).hand;
  step(h2, 0, 'raise', 10n * TEL);
  step(h2, 1, 'call');
  step(h2, 2, 'raise', 22n * TEL);
  const l2 = legalActions(h2);
  eq([l2.seat, l2.canRaise, l2.minRaiseTo], [0, true, 34n * TEL]);
});

await group('uncalled bet refund', () => {
  const t = mkTable([100n * TEL, 100n * TEL]);
  const { hand } = startHand(t, makeDeck(), 1);
  const ev = [...step(hand, 0, 'raise', 20n * TEL), ...step(hand, 1, 'fold')];
  eq(types(ev), ['action', 'action', 'refund', 'streetEnd', 'payout', 'handEnd']);
  eq(ev[2], { type: 'refund', seat: 0, amount: 18n * TEL });
  eq(ev[4].pots, [{ amount: 4n * TEL, rake: 0n, winners: [{ seat: 0, amount: 4n * TEL }], handName: null }]);
  eq(ev[5].stacks, { 0: 102n * TEL, 1: 98n * TEL });

  const t2 = mkTable([100n * TEL, 40n * TEL]);
  const deck = rigDeck([1, 0], { 0: ['As', 'Ad'], 1: ['7h', '2c'] }, ['9s', '8d', '3c', '4h', 'Jd']);
  const h2 = startHand(t2, deck, 1).hand;
  const e2 = [...step(h2, 0, 'raise', 100n * TEL), ...step(h2, 1, 'call')];
  eq(e2[1].action, 'allin');
  eq(e2[2], { type: 'refund', seat: 0, amount: 60n * TEL });
  eq(types(e2).slice(3, 5), ['streetEnd', 'allInShowdown']);
  eq(e2.at(-1).stacks, { 0: 136n * TEL, 1: 0n });
  eq(e2.at(-1).rakeTotal, 4n * TEL);
  eq(sumStacks(t2) + 4n * TEL, 140n * TEL);
});

await group('split pot with odd wei', () => {
  const t = mkTable([100n, 100n, 100n], { sb: 1n, bb: 2n, rakeBps: 0 });
  const deck = rigDeck([1, 2, 0], { 0: ['2c', '3d'], 1: ['6c', '7d'], 2: ['4c', '5d'] }, ['Ah', 'Kd', 'Qc', 'Jh', 'Ts']);
  const { hand } = startHand(t, deck, 1);
  step(hand, 0, 'call');
  step(hand, 1, 'fold');
  step(hand, 2, 'check');
  const ev = playPassive(hand);
  const payout = ev.find((e) => e.type === 'payout');
  eq(payout.pots.length, 1);
  eq(payout.pots[0].amount, 5n);
  eq(payout.pots[0].winners, [
    { seat: 2, amount: 3n },
    { seat: 0, amount: 2n },
  ]);
  eq(ev.at(-1).stacks, { 0: 100n, 1: 99n, 2: 101n });
  eq(sumStacks(t), 300n);
});

await group('rake', () => {
  // Small pot, uncapped: 5% of 4 TEL.
  const t = mkTable([100n * TEL, 100n * TEL]);
  const deck = rigDeck([1, 0], { 0: ['As', 'Ad'], 1: ['7h', '2c'] }, ['9s', '8d', '3c', 'Kh', 'Jd']);
  const h = startHand(t, deck, 1).hand;
  const ev = playPassive(h);
  eq(h.rakeTotal, TEL / 5n);
  eq(ev.at(-1).stacks, { 0: 100n * TEL - 2n * TEL + 4n * TEL - TEL / 5n, 1: 98n * TEL });

  // Capped at 3 BB.
  const t2 = mkTable([2000n * TEL, 2000n * TEL]);
  const d2 = rigDeck([1, 0], { 0: ['As', 'Ad'], 1: ['7h', '2c'] }, ['9s', '8d', '3c', 'Kh', 'Jd']);
  const h2 = startHand(t2, d2, 1).hand;
  const e2 = [...step(h2, 0, 'raise', 2000n * TEL), ...step(h2, 1, 'call')];
  const p2 = e2.find((e) => e.type === 'payout');
  eq(p2.rakeTotal, 3n * BB);
  eq(p2.pots[0].rake, 3n * BB);
  eq(p2.pots[0].winners[0].amount, 4000n * TEL - 3n * BB);

  // Hand ends preflop: no rake.
  const t3 = mkTable([100n * TEL, 100n * TEL, 100n * TEL]);
  const h3 = startHand(t3, makeDeck(), 1).hand;
  step(h3, 0, 'raise', 30n * TEL);
  step(h3, 1, 'fold');
  const e3 = step(h3, 2, 'fold');
  ok(!e3.some((e) => e.type === 'street'));
  ok(h3.finished);
  eq(h3.rakeTotal, 0n);
  eq(e3.find((e) => e.type === 'payout').rakeTotal, 0n);

  // Flop dealt, then everyone folds: rake is taken on the settled pot.
  const t4 = mkTable([100n * TEL, 100n * TEL]);
  const h4 = startHand(t4, makeDeck(), 1).hand;
  step(h4, 0, 'call');
  step(h4, 1, 'check');
  step(h4, 1, 'raise', 4n * TEL);
  step(h4, 0, 'fold');
  eq(h4.rakeTotal, TEL / 5n);
  eq(sumStacks(t4) + h4.rakeTotal, 200n * TEL);
});

await group('equity', () => {
  const full = equity({ 0: ['Ah', 'Ad'], 1: ['Kh', 'Kd'] }, ['9c', '8h', '3s', '2d', '4c']);
  eq(full, { 0: 100, 1: 0 });
  const tie = equity({ 0: ['2c', '3d'], 1: ['4c', '5d'] }, ['Ah', 'Kd', 'Qc', 'Jh', 'Ts']);
  eq(tie, { 0: 50, 1: 50 });
  const turn = equity({ 0: ['Ah', 'Ad'], 1: ['Kh', 'Kd'] }, ['Qs', 'Js', '2c', '3d']);
  ok(Math.abs(turn[1] - (100 * 2) / 44) < 1e-9);
  ok(Math.abs(turn[0] + turn[1] - 100) < 1e-9);
  const pre = equity({ 0: ['Ah', 'Ad'], 1: ['Kh', 'Kd'] }, []);
  ok(pre[0] > 75 && pre[0] < 90, 'AA vs KK preflop near 82%: ' + pre[0]);
  eq(equity({ 0: ['Ah', 'Ad'], 1: ['Kh', 'Kd'] }, []), pre, 'seeded, so repeatable');
  const dead = equity({ 0: ['Ah', 'Ad'], 1: ['Kh', 'Kd'] }, ['Qs', 'Js', '2c', '3d'], ['Ks', 'Kc']);
  eq(dead[1], 0);
  throws(() => equity({ 0: ['Ah', 'Ad'], 1: ['Ah', 'Kd'] }, []));
});

// ------------------------------------------------------------------ randomized conservation

const NUMBER_KEYS = new Set(['seat', 'cardIndex', 'category', 'button', 'sbSeat', 'bbSeat', 'handId', 'seats', 'eligible']);
const MONEY_KEYS = new Set(['amount', 'to', 'stackAfter', 'potAfter', 'rake', 'rakeTotal']);

function checkEventTypes(value, key, ctx) {
  if (typeof value === 'number') {
    assert.ok(NUMBER_KEYS.has(key), ctx + ': unexpected Number under key ' + key);
    return;
  }
  if (MONEY_KEYS.has(key)) assert.equal(typeof value, 'bigint', ctx + ': ' + key + ' must be BigInt');
  if (Array.isArray(value)) {
    for (const v of value) checkEventTypes(v, key, ctx);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      checkEventTypes(v, key === 'stacks' ? 'stack-value' : k, ctx);
    }
  } else if (key === 'stack-value') {
    assert.equal(typeof value, 'bigint', ctx + ': stack value must be BigInt');
  }
}

function randomAction(hand, rng) {
  const la = legalActions(hand);
  const r = rng();
  if (r < 0.12 && la.callAmount > 0n) return { seat: la.seat, type: 'fold' };
  if (la.canRaise && r > 0.6) {
    let to;
    if (r > 0.92) {
      to = la.maxRaiseTo;
    } else {
      const range = la.maxRaiseTo - la.minRaiseTo;
      to = la.minRaiseTo + (range > 0n ? BigInt(Math.floor(rng() * Number(range))) : 0n);
      if (to > la.maxRaiseTo) to = la.maxRaiseTo;
      if (to < la.minRaiseTo) to = la.minRaiseTo;
    }
    return { seat: la.seat, type: 'raise', amount: to };
  }
  return { seat: la.seat, type: la.canCheck ? 'check' : 'call' };
}

function randomStack(rng) {
  if (rng() < 0.12) return BigInt(1 + Math.floor(rng() * 5000)) * 1000n;
  return (BigInt(1 + Math.floor(rng() * 300)) * TEL) / BigInt(1 + Math.floor(rng() * 7));
}

await group('chip conservation over 5,000 random hands', () => {
  const rng = mulberry32(20261220);
  const HANDS_PER_TABLE = 10;
  const TABLES = 500;
  let hands = 0;
  let showdowns = 0;
  let allInRunouts = 0;
  let refunds = 0;
  let rakeHands = 0;
  for (let ti = 0; ti < TABLES; ti++) {
    const n = 2 + Math.floor(rng() * 5);
    const t = mkTable(Array.from({ length: n }, () => randomStack(rng)));
    for (let hi = 0; hi < HANDS_PER_TABLE; hi++) {
      t.seats.forEach((s, i) => {
        if (s.stack === 0n) addChips(t, i, randomStack(rng) + 1n);
      });
      const deck = makeDeck();
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      const before = sumStacks(t);
      const ctx = 'table ' + ti + ' hand ' + hi;
      const { hand, events } = startHand(t, deck, hands);
      const all = [...events];
      let guard = 0;
      while (!hand.finished) {
        if (++guard > 400) throw new Error(ctx + ': hand did not terminate');
        const inPlay = sumStacks(t) + hand.committed.reduce((a, b) => a + b, 0n);
        assert.equal(inPlay, before, ctx + ': stacks + committed drifted mid-hand');
        all.push(...act(hand, randomAction(hand, rng)));
      }
      checks++;
      all.forEach((e) => checkEventTypes(e, e.type, ctx + ' ' + e.type));
      assert.equal(all[0].type, 'handStart');
      assert.equal(all.at(-1).type, 'handEnd');
      assert.equal(all.at(-2).type, 'payout');
      assert.equal(sumStacks(t) + all.at(-1).rakeTotal, before, ctx + ': chips not conserved');
      assert.equal(all.at(-1).rakeTotal, hand.rakeTotal);
      const handEnd = all.at(-1);
      for (const [seat, stack] of Object.entries(handEnd.stacks)) assert.equal(stack, t.seats[seat].stack);
      if (!all.some((e) => e.type === 'street')) assert.equal(hand.rakeTotal, 0n, ctx + ': preflop-only hand was raked');
      const payout = all.at(-2);
      for (const pot of payout.pots) {
        assert.equal(pot.winners.reduce((s, w) => s + w.amount, 0n), pot.amount - pot.rake, ctx + ': pot does not add up');
      }
      if (all.some((e) => e.type === 'showdown')) showdowns++;
      if (all.some((e) => e.type === 'allInShowdown')) allInRunouts++;
      if (all.some((e) => e.type === 'refund')) refunds++;
      if (hand.rakeTotal > 0n) rakeHands++;
      hands++;
    }
  }
  eq(hands, 5000);
  ok(showdowns > 500 && allInRunouts > 200 && refunds > 100 && rakeHands > 500, 'coverage: ' + [showdowns, allInRunouts, refunds, rakeHands].join('/'));
  console.log('     (showdowns ' + showdowns + ', all-in runouts ' + allInRunouts + ', refunds ' + refunds + ', raked hands ' + rakeHands + ')');
});

if (failed) {
  console.log('ENGINE SELF-TEST FAIL');
  process.exit(1);
}
console.log('ENGINE SELF-TEST PASS (' + checks + ' checks)');
