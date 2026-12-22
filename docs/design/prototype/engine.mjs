// Pure, dependency-free No-Limit Texas Hold'em engine for the TelcoinPoker UI prototype.
// Runs unchanged in a browser and in node. All chip amounts are BigInt wei (TEL has 18 decimals).
// Every state change is reported as an ordered event, so a UI can animate from the stream alone.
//
// Conventions worth knowing:
// - No burn cards: hole cards come from deck[0 .. 2n-1] in dealing order, then the board follows
//   (flop 3, turn 1, river 1) from the next deck positions.
// - A raise that is smaller than the last full raise (an all-in for less) never reopens betting for
//   seats that already acted. Short all-ins are judged one at a time, not cumulatively.
// - Seat-indexed hand fields (streetBets, committed, folded, allIn, hole) are arrays of table size;
//   seats that are not in the hand hold 0n / false / null. hand.players lists the seats in the hand.

export const TEL = 10n ** 18n;

const RANKS = '23456789TJQKA';
const SUITS = 'shdc';
const BPS_DENOMINATOR = 10000n;
const CATEGORY_BASE = 16 ** 5;
const EQUITY_SAMPLES = 5000;
const EQUITY_ENUMERATE_MAX_MISSING = 2;

// ---------------------------------------------------------------- money formatting

export function formatTel(wei, maxDecimals = 2) {
  if (typeof wei !== 'bigint') throw new TypeError('formatTel expects a BigInt');
  const negative = wei < 0n;
  const abs = negative ? -wei : wei;
  const digits = Math.max(0, Math.min(18, maxDecimals));
  const frac = (abs % TEL).toString().padStart(18, '0').slice(0, digits).replace(/0+$/, '');
  const whole = (abs / TEL).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = frac ? whole + '.' + frac : whole;
  return negative && body !== '0' ? '-' + body : body;
}

// ---------------------------------------------------------------- cards, hashing, deck

export function makeDeck() {
  const deck = [];
  for (const s of SUITS) for (const r of RANKS) deck.push(r + s);
  return deck;
}

const HEX_RE = /^(0x)?([0-9a-fA-F]{2})+$/;

function hexToBytes(hex) {
  const s = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (s.length % 2 !== 0 || /[^0-9a-fA-F]/.test(s)) throw new Error('invalid hex string');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Even-length hex (optional 0x) is hashed as bytes; any other string is hashed as UTF-8.
export async function sha256Hex(hexOrString) {
  const bytes = HEX_RE.test(hexOrString) ? hexToBytes(hexOrString) : new TextEncoder().encode(hexOrString);
  return bytesToHex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)));
}

export function randomSeedHex() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

// Fisher-Yates driven by SHA-256(serverSeed || playerSeeds... || counter) blocks, rejection sampled.
export async function deriveDeck(serverSeedHex, playerSeedsHex = []) {
  const parts = [serverSeedHex, ...playerSeedsHex].map(hexToBytes);
  const seedLength = parts.reduce((n, p) => n + p.length, 0);
  const input = new Uint8Array(seedLength + 4);
  let offset = 0;
  for (const p of parts) {
    input.set(p, offset);
    offset += p.length;
  }
  const counterView = new DataView(input.buffer);
  let counter = 0;
  let block = new Uint8Array(0);
  let blockPos = 0;

  async function nextU32() {
    if (blockPos + 4 > block.length) {
      counterView.setUint32(seedLength, counter++, false);
      block = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', input));
      blockPos = 0;
    }
    const v = new DataView(block.buffer).getUint32(blockPos, false);
    blockPos += 4;
    return v;
  }

  async function randomBelow(n) {
    const range = 0x100000000;
    const limit = range - (range % n);
    for (;;) {
      const v = await nextU32();
      if (v < limit) return v % n;
    }
  }

  const deck = makeDeck();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = await randomBelow(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

// ---------------------------------------------------------------- hand evaluation

const SINGULAR = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'];
const PLURAL = ['twos', 'threes', 'fours', 'fives', 'sixes', 'sevens', 'eights', 'nines', 'tens', 'jacks', 'queens', 'kings', 'aces'];

function rankValue(card) {
  return RANKS.indexOf(card[0]) + 2;
}

function assertCard(card) {
  if (typeof card !== 'string' || card.length !== 2 || !RANKS.includes(card[0]) || !SUITS.includes(card[1])) {
    throw new Error('invalid card: ' + String(card));
  }
}

const COMBOS = {};
for (const n of [5, 6, 7]) {
  const out = [];
  const pick = (start, chosen) => {
    if (chosen.length === 5) {
      out.push(chosen.slice());
      return;
    }
    for (let i = start; i < n; i++) {
      chosen.push(i);
      pick(i + 1, chosen);
      chosen.pop();
    }
  };
  pick(0, []);
  COMBOS[n] = out;
}

// Score of exactly five cards: category * 16^5 plus the tiebreak ranks packed four bits each.
function score5(cs) {
  const r = [rankValue(cs[0]), rankValue(cs[1]), rankValue(cs[2]), rankValue(cs[3]), rankValue(cs[4])].sort((a, b) => b - a);
  const flush = cs[0][1] === cs[1][1] && cs[1][1] === cs[2][1] && cs[2][1] === cs[3][1] && cs[3][1] === cs[4][1];
  const distinct = r[0] !== r[1] && r[1] !== r[2] && r[2] !== r[3] && r[3] !== r[4];
  let straightHigh = 0;
  if (distinct) {
    if (r[0] - r[4] === 4) straightHigh = r[0];
    else if (r[0] === 14 && r[1] === 5 && r[4] === 2) straightHigh = 5;
  }
  if (straightHigh) return (flush ? 8 : 4) * CATEGORY_BASE + straightHigh * 16 ** 4;

  const groups = [];
  for (const rank of r) {
    const last = groups[groups.length - 1];
    if (last && last[1] === rank) last[0]++;
    else groups.push([1, rank]);
  }
  groups.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const top = groups[0][0];
  const second = groups[1] ? groups[1][0] : 0;
  let category;
  if (top === 4) category = 7;
  else if (top === 3 && second === 2) category = 6;
  else if (flush) category = 5;
  else if (top === 3) category = 3;
  else if (top === 2 && second === 2) category = 2;
  else if (top === 2) category = 1;
  else category = 0;
  let packed = 0;
  for (let i = 0; i < groups.length; i++) packed += groups[i][1] * 16 ** (4 - i);
  return category * CATEGORY_BASE + packed;
}

function bestOf(cards) {
  const combos = COMBOS[cards.length];
  const tmp = [null, null, null, null, null];
  let best = -1;
  let bestCombo = null;
  for (const combo of combos) {
    for (let i = 0; i < 5; i++) tmp[i] = cards[combo[i]];
    const s = score5(tmp);
    if (s > best) {
      best = s;
      bestCombo = combo;
    }
  }
  return { score: best, cards: bestCombo.map((i) => cards[i]) };
}

function bestScore(cards) {
  return bestOf(cards).score;
}

// Orders the five cards most significant first (groups by size, then rank; the wheel ends in the ace).
function orderBest5(five, score) {
  const category = Math.floor(score / CATEGORY_BASE);
  const wheel = (category === 4 || category === 8) && Math.floor((score % CATEGORY_BASE) / 16 ** 4) === 5;
  const value = (c) => (wheel && c[0] === 'A' ? 1 : rankValue(c));
  const counts = new Map();
  for (const c of five) counts.set(value(c), (counts.get(value(c)) || 0) + 1);
  return five.slice().sort((a, b) => counts.get(value(b)) - counts.get(value(a)) || value(b) - value(a));
}

function handName(category, o) {
  const rank = (c) => rankValue(c) - 2;
  switch (category) {
    case 8:
      return o[0][0] === 'A' ? 'Royal flush' : 'Straight flush, ' + SINGULAR[rank(o[0])] + ' high';
    case 7:
      return 'Four of a kind, ' + PLURAL[rank(o[0])];
    case 6:
      return 'Full house, ' + PLURAL[rank(o[0])] + ' full of ' + PLURAL[rank(o[3])];
    case 5:
      return 'Flush, ' + SINGULAR[rank(o[0])] + ' high';
    case 4:
      return 'Straight, ' + SINGULAR[rank(o[0])] + ' high';
    case 3:
      return 'Three of a kind, ' + PLURAL[rank(o[0])];
    case 2:
      return 'Two pair, ' + PLURAL[rank(o[0])] + ' and ' + PLURAL[rank(o[2])];
    case 1:
      return 'Pair of ' + PLURAL[rank(o[0])];
    default:
      return 'High card, ' + SINGULAR[rank(o[0])];
  }
}

export function evaluate(cards) {
  if (!Array.isArray(cards) || cards.length < 5 || cards.length > 7) throw new Error('evaluate needs 5 to 7 cards');
  cards.forEach(assertCard);
  if (new Set(cards).size !== cards.length) throw new Error('duplicate card');
  const best = bestOf(cards);
  const category = Math.floor(best.score / CATEGORY_BASE);
  const best5 = orderBest5(best.cards, best.score);
  return { score: best.score, category, name: handName(category, best5), best5 };
}

// ---------------------------------------------------------------- table

export function createTable({ seats, smallBlind, bigBlind, rakeBps = 500, rakeCapBB = 3n }) {
  if (!Number.isInteger(seats) || seats < 2) throw new Error('a table needs at least 2 seats');
  if (typeof smallBlind !== 'bigint' || typeof bigBlind !== 'bigint' || smallBlind <= 0n || bigBlind < smallBlind) {
    throw new Error('blinds must be BigInt wei with 0 < smallBlind <= bigBlind');
  }
  return {
    seats: Array(seats).fill(null),
    button: seats - 1,
    hand: null,
    config: { seats, smallBlind, bigBlind, rakeBps: BigInt(rakeBps), rakeCapBB: BigInt(rakeCapBB) },
  };
}

function inActiveHand(table, seatIndex) {
  const h = table.hand;
  return Boolean(h && !h.finished && h.inHand[seatIndex]);
}

function assertSeatIndex(table, seatIndex) {
  if (!Number.isInteger(seatIndex) || seatIndex < 0 || seatIndex >= table.seats.length) throw new Error('bad seat index');
}

export function sit(table, seatIndex, { id, name, stack }) {
  assertSeatIndex(table, seatIndex);
  if (table.seats[seatIndex]) throw new Error('seat is taken');
  if (typeof stack !== 'bigint' || stack < 0n) throw new Error('stack must be a non-negative BigInt');
  table.seats[seatIndex] = { id, name, stack, sittingOut: false };
  return table.seats[seatIndex];
}

export function standUp(table, seatIndex) {
  assertSeatIndex(table, seatIndex);
  if (!table.seats[seatIndex]) throw new Error('seat is empty');
  if (inActiveHand(table, seatIndex)) throw new Error('cannot stand up during a hand');
  const player = table.seats[seatIndex];
  table.seats[seatIndex] = null;
  return player;
}

export function addChips(table, seatIndex, amount) {
  assertSeatIndex(table, seatIndex);
  if (!table.seats[seatIndex]) throw new Error('seat is empty');
  if (inActiveHand(table, seatIndex)) throw new Error('cannot add chips during a hand');
  if (typeof amount !== 'bigint' || amount <= 0n) throw new Error('amount must be a positive BigInt');
  table.seats[seatIndex].stack += amount;
  return table.seats[seatIndex].stack;
}

// ---------------------------------------------------------------- hand helpers

function sumOf(arr) {
  return arr.reduce((a, b) => a + b, 0n);
}

function totalPot(hand) {
  return sumOf(hand.committed);
}

function aliveSeats(hand) {
  return hand.players.filter((i) => !hand.folded[i]);
}

function isAble(hand, i) {
  return hand.inHand[i] && !hand.folded[i] && !hand.allIn[i];
}

function ableSeats(hand) {
  return hand.players.filter((i) => isAble(hand, i));
}

function seatsFrom(hand, startSeat) {
  const n = hand.table.seats.length;
  const out = [];
  for (let k = 0; k < n; k++) out.push((startSeat + k) % n);
  return out;
}

function nextSeatWhere(n, from, pred) {
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n;
    if (pred(i)) return i;
  }
  return -1;
}

function makeStacksView(hand) {
  const out = {};
  hand.table.seats.forEach((s, i) => {
    if (s) out[i] = s.stack;
  });
  return out;
}

export function potsOf(hand) {
  const live = hand.players.filter((i) => !hand.folded[i] && hand.committed[i] > 0n);
  if (live.length === 0) return [];
  const levels = [...new Set(live.map((i) => hand.committed[i]))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const pots = [];
  let prev = 0n;
  for (const level of levels) {
    let amount = 0n;
    for (const c of hand.committed) {
      const slice = (c < level ? c : level) - prev;
      if (slice > 0n) amount += slice;
    }
    pots.push({ amount, eligible: live.filter((i) => hand.committed[i] >= level) });
    prev = level;
  }
  const leftover = totalPot(hand) - sumOf(pots.map((p) => p.amount));
  if (leftover > 0n) pots[pots.length - 1].amount += leftover;
  return pots;
}

function revealsOf(hand, seats) {
  const out = {};
  for (const i of seats) out[i] = hand.hole[i].slice();
  return out;
}

// ---------------------------------------------------------------- hand lifecycle

export function startHand(table, deck, handId) {
  if (table.hand && !table.hand.finished) throw new Error('a hand is already in progress');
  const n = table.seats.length;
  const players = [];
  table.seats.forEach((s, i) => {
    if (s && !s.sittingOut && s.stack > 0n) players.push(i);
  });
  if (players.length < 2) throw new Error('need at least 2 seated players with chips');
  if (!Array.isArray(deck) || deck.length < players.length * 2 + 5) throw new Error('deck is too short');

  const inPlay = (i) => players.includes(i);
  const button = nextSeatWhere(n, table.button, inPlay);
  table.button = button;
  const bbSeat = players.length === 2 ? nextSeatWhere(n, button, inPlay) : nextSeatWhere(n, nextSeatWhere(n, button, inPlay), inPlay);
  const sbSeat = players.length === 2 ? button : nextSeatWhere(n, button, inPlay);

  const zeros = () => Array(n).fill(0n);
  const flags = (v) => Array(n).fill(v);
  const hand = {
    table,
    handId,
    players,
    inHand: Array.from({ length: n }, (_, i) => inPlay(i)),
    deck: deck.slice(),
    deckPos: 0,
    button,
    sbSeat,
    bbSeat,
    street: 'preflop',
    board: [],
    hole: flags(null),
    streetBets: zeros(),
    committed: zeros(),
    folded: flags(false),
    allIn: flags(false),
    pending: flags(false),
    raiseAllowed: flags(true),
    currentBet: 0n,
    lastRaiseSize: table.config.bigBlind,
    lastActor: bbSeat,
    toAct: null,
    finished: false,
    rakeTotal: 0n,
  };
  Object.defineProperty(hand, 'stacks', { get: () => makeStacksView(hand), enumerable: true });
  table.hand = hand;

  const events = [{ type: 'handStart', handId, button, sbSeat, bbSeat, seats: players.slice() }];
  postBlind(hand, sbSeat, table.config.smallBlind, 'sb', events);
  postBlind(hand, bbSeat, table.config.bigBlind, 'bb', events);
  hand.currentBet = hand.streetBets.reduce((m, b) => (b > m ? b : m), 0n);

  const dealOrder = [];
  const ring = seatsFrom(hand, button + 1).filter(inPlay);
  for (const cardIndex of [0, 1]) for (const seat of ring) dealOrder.push({ seat, cardIndex });
  for (const seat of players) hand.hole[seat] = [null, null];
  for (const { seat, cardIndex } of dealOrder) hand.hole[seat][cardIndex] = hand.deck[hand.deckPos++];
  events.push({ type: 'deal', order: dealOrder });

  for (const i of players) hand.pending[i] = isAble(hand, i);
  progress(hand, events);
  return { hand, events };
}

function postBlind(hand, seat, wanted, kind, events) {
  const s = hand.table.seats[seat];
  const amount = wanted < s.stack ? wanted : s.stack;
  s.stack -= amount;
  hand.streetBets[seat] += amount;
  hand.committed[seat] += amount;
  if (s.stack === 0n) hand.allIn[seat] = true;
  events.push({ type: 'blind', seat, amount, kind, stackAfter: s.stack });
}

function roundDone(hand) {
  const able = ableSeats(hand);
  if (able.length === 0) return true;
  if (able.length === 1) return hand.streetBets[able[0]] >= hand.currentBet;
  return !able.some((i) => hand.pending[i]);
}

function nextActor(hand) {
  const n = hand.table.seats.length;
  for (let k = 1; k <= n; k++) {
    const i = (hand.lastActor + k) % n;
    if (isAble(hand, i) && hand.pending[i]) return i;
  }
  for (let k = 1; k <= n; k++) {
    const i = (hand.lastActor + k) % n;
    if (isAble(hand, i)) return i;
  }
  throw new Error('internal error: no seat can act');
}

function progress(hand, events) {
  for (;;) {
    const alive = aliveSeats(hand);
    if (alive.length === 1) {
      closeStreet(hand, events);
      finishHand(hand, events, false);
      return;
    }
    if (!roundDone(hand)) {
      hand.toAct = nextActor(hand);
      return;
    }
    hand.toAct = null;
    closeStreet(hand, events);
    if (hand.street === 'river') {
      finishHand(hand, events, true);
      return;
    }
    if (ableSeats(hand).length <= 1) {
      events.push({ type: 'allInShowdown', reveals: revealsOf(hand, alive) });
      while (hand.street !== 'river') dealStreet(hand, events);
      finishHand(hand, events, true);
      return;
    }
    dealStreet(hand, events);
  }
}

// Returns an uncalled bet to its owner, then moves the street bets into the pot.
function closeStreet(hand, events) {
  const bets = hand.streetBets;
  const top = bets.reduce((m, b) => (b > m ? b : m), 0n);
  const toppers = hand.players.filter((i) => bets[i] === top);
  if (toppers.length === 1 && top > 0n) {
    const seat = toppers[0];
    const second = hand.players.filter((i) => i !== seat).reduce((m, i) => (bets[i] > m ? bets[i] : m), 0n);
    const refund = top - second;
    if (refund > 0n) {
      const s = hand.table.seats[seat];
      s.stack += refund;
      bets[seat] -= refund;
      hand.committed[seat] -= refund;
      hand.allIn[seat] = false;
      events.push({ type: 'refund', seat, amount: refund });
    }
  }
  events.push({ type: 'streetEnd', street: hand.street, pots: potsOf(hand) });
  hand.streetBets = hand.streetBets.map(() => 0n);
  hand.currentBet = 0n;
}

function dealStreet(hand, events) {
  const next = { preflop: 'flop', flop: 'turn', turn: 'river' }[hand.street];
  const count = next === 'flop' ? 3 : 1;
  const cards = hand.deck.slice(hand.deckPos, hand.deckPos + count);
  hand.deckPos += count;
  hand.board.push(...cards);
  hand.street = next;
  hand.currentBet = 0n;
  hand.lastRaiseSize = hand.table.config.bigBlind;
  hand.lastActor = hand.button;
  for (const i of hand.players) {
    hand.pending[i] = isAble(hand, i);
    hand.raiseAllowed[i] = true;
  }
  events.push({ type: 'street', street: next, cards, board: hand.board.slice() });
}

function finishHand(hand, events, contested) {
  const { table } = hand;
  const { bigBlind, rakeBps, rakeCapBB } = table.config;
  const alive = aliveSeats(hand);
  const pots = potsOf(hand);
  const scores = {};
  const evals = {};

  if (contested) {
    const ranks = {};
    for (const i of alive) {
      const ev = evaluate([...hand.hole[i], ...hand.board]);
      scores[i] = ev.score;
      evals[i] = ev;
      ranks[i] = { name: ev.name, best5: ev.best5, category: ev.category };
    }
    events.push({ type: 'showdown', reveals: revealsOf(hand, alive), ranks });
  }

  const raked = hand.board.length >= 3;
  const cap = rakeCapBB * bigBlind;
  const ringOrder = seatsFrom(hand, hand.button + 1);
  let rakeTotal = 0n;
  const payoutPots = [];

  for (const pot of pots) {
    let rake = 0n;
    if (raked) {
      rake = (pot.amount * rakeBps) / BPS_DENOMINATOR;
      if (rake > cap - rakeTotal) rake = cap - rakeTotal;
    }
    rakeTotal += rake;
    const net = pot.amount - rake;

    let contenders = pot.eligible.filter((i) => !hand.folded[i]);
    let name = null;
    if (contested) {
      const best = contenders.reduce((m, i) => (scores[i] > m ? scores[i] : m), -1);
      contenders = contenders.filter((i) => scores[i] === best);
      name = evals[contenders[0]].name;
    }
    contenders.sort((a, b) => ringOrder.indexOf(a) - ringOrder.indexOf(b));
    const share = net / BigInt(contenders.length);
    const odd = Number(net % BigInt(contenders.length));
    const winners = contenders.map((seat, k) => ({ seat, amount: share + (k < odd ? 1n : 0n) }));
    for (const w of winners) table.seats[w.seat].stack += w.amount;
    payoutPots.push({ amount: pot.amount, rake, winners, handName: name });
  }

  hand.rakeTotal = rakeTotal;
  hand.finished = true;
  hand.toAct = null;
  events.push({ type: 'payout', pots: payoutPots, rakeTotal });
  events.push({ type: 'handEnd', stacks: makeStacksView(hand), rakeTotal });
}

// ---------------------------------------------------------------- actions

export function legalActions(hand) {
  const seat = hand.toAct;
  if (hand.finished || seat === null || seat === undefined) return null;
  const stack = hand.table.seats[seat].stack;
  const owed = hand.currentBet - hand.streetBets[seat];
  const callAmount = owed < stack ? owed : stack;
  const maxRaiseTo = hand.streetBets[seat] + stack;
  let minRaiseTo = hand.currentBet + hand.lastRaiseSize;
  if (minRaiseTo > maxRaiseTo) minRaiseTo = maxRaiseTo;
  const othersAble = ableSeats(hand).some((i) => i !== seat);
  const canRaise = hand.raiseAllowed[seat] && othersAble && maxRaiseTo > hand.currentBet;
  return {
    seat,
    canFold: true,
    canCheck: owed === 0n,
    callAmount,
    canRaise,
    minRaiseTo,
    maxRaiseTo,
    pot: totalPot(hand),
  };
}

export function act(hand, { seat, type, amount }) {
  if (hand.finished) throw new Error('hand is finished');
  if (seat !== hand.toAct) throw new Error('not seat ' + seat + ' turn (to act: ' + hand.toAct + ')');
  const legal = legalActions(hand);
  const player = hand.table.seats[seat];
  let added = 0n;
  let action;
  let kind = type;

  if (type === 'fold') {
    action = 'fold';
  } else if (type === 'check') {
    if (!legal.canCheck) throw new Error('cannot check: there is a bet to call');
    action = 'check';
  } else if (type === 'call') {
    if (legal.callAmount === 0n) throw new Error('nothing to call');
    added = legal.callAmount;
    action = 'call';
  } else if (type === 'raise') {
    if (typeof amount !== 'bigint') throw new Error('raise amount must be a BigInt (raise-to total)');
    if (!legal.canRaise) throw new Error('raise is not allowed here');
    if (amount > legal.maxRaiseTo) throw new Error('raise exceeds the seat stack');
    if (amount < legal.minRaiseTo) throw new Error('raise is below the minimum raise');
    added = amount - hand.streetBets[seat];
    kind = hand.currentBet === 0n ? 'bet' : 'raise';
    action = kind;
  } else {
    throw new Error('unknown action type: ' + String(type));
  }

  if (type === 'fold') {
    hand.folded[seat] = true;
  } else {
    player.stack -= added;
    hand.streetBets[seat] += added;
    hand.committed[seat] += added;
    if (player.stack === 0n && added > 0n) {
      hand.allIn[seat] = true;
      if (action !== 'check') action = 'allin';
    }
  }

  if (type === 'raise') {
    const increment = amount - hand.currentBet;
    const full = increment >= hand.lastRaiseSize;
    if (full) hand.lastRaiseSize = increment;
    hand.currentBet = amount;
    for (const i of ableSeats(hand)) {
      if (i === seat) continue;
      hand.pending[i] = true;
      if (full) hand.raiseAllowed[i] = true;
    }
  }
  hand.pending[seat] = false;
  hand.raiseAllowed[seat] = false;
  hand.lastActor = seat;

  const events = [
    {
      type: 'action',
      seat,
      action,
      kind,
      amount: added,
      to: hand.streetBets[seat],
      stackAfter: player.stack,
      potAfter: totalPot(hand),
    },
  ];
  progress(hand, events);
  return events;
}

// ---------------------------------------------------------------- equity (display only, Numbers)

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function equity(holeBySeat, board = [], deadCards = []) {
  const seats = Object.keys(holeBySeat);
  const known = new Set();
  for (const c of [...seats.flatMap((s) => holeBySeat[s]), ...board, ...deadCards]) {
    assertCard(c);
    if (known.has(c)) throw new Error('duplicate card: ' + c);
    known.add(c);
  }
  const missing = 5 - board.length;
  if (missing < 0) throw new Error('board has more than 5 cards');
  const rest = makeDeck().filter((c) => !known.has(c));
  const wins = Object.fromEntries(seats.map((s) => [s, 0]));
  let total = 0;

  const tally = (extra) => {
    const full = board.concat(extra);
    let best = -1;
    let winners = [];
    for (const s of seats) {
      const sc = bestScore(holeBySeat[s].concat(full));
      if (sc > best) {
        best = sc;
        winners = [s];
      } else if (sc === best) winners.push(s);
    }
    for (const s of winners) wins[s] += 1 / winners.length;
    total += 1;
  };

  if (missing === 0) {
    tally([]);
  } else if (missing <= EQUITY_ENUMERATE_MAX_MISSING) {
    if (missing === 1) {
      for (const a of rest) tally([a]);
    } else {
      for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) tally([rest[i], rest[j]]);
    }
  } else {
    const rng = mulberry32(0x9e3779b9);
    const pool = rest.slice();
    for (let s = 0; s < EQUITY_SAMPLES; s++) {
      for (let k = 0; k < missing; k++) {
        const j = k + Math.floor(rng() * (pool.length - k));
        [pool[k], pool[j]] = [pool[j], pool[k]];
      }
      tally(pool.slice(0, missing));
    }
  }
  return Object.fromEntries(seats.map((s) => [s, (100 * wins[s]) / total]));
}
