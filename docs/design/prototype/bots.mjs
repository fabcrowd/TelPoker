// Simulated opponents. Preflop uses a Chen-formula tier chart, postflop uses the engine's
// evaluate and equity with position and pot odds. All chip maths stays BigInt.
import { TEL, evaluate, equity, makeDeck } from './engine.mjs';

export const BOTS = [
  { name: 'Mika', country: 'JP', style: 'station', stack: 3200n, hue: 0 },
  { name: 'Okonkwo', country: 'NG', style: 'aggressive', stack: 8100n, hue: 1 },
  { name: 'Lena_K', country: 'DE', style: 'tight', stack: 5100n, hue: 2 },
  { name: 'Sven', country: 'SE', style: 'loose', stack: 6350n, hue: 3 },
  { name: 'Tomasz', country: 'PL', style: 'balanced', stack: 12480n, hue: 4 },
];

// open / limp: preflop strength needed. threeBet / callPre: facing a raise.
// valueBet / raiseAt: postflop equity. margin: added to pot odds before a call. sizes: percent of pot.
const STYLE = {
  tight: { open: 0.46, limp: 1, threeBet: 0.7, callPre: 0.5, valueBet: 0.62, raiseAt: 0.86, margin: 0.07, bluff: 0.04, sizes: [50, 66, 75], openX: [3, 3.5] },
  loose: { open: 0.3, limp: 0.22, threeBet: 0.66, callPre: 0.3, valueBet: 0.55, raiseAt: 0.84, margin: -0.02, bluff: 0.1, sizes: [33, 50, 66], openX: [2.5, 3] },
  aggressive: { open: 0.34, limp: 1, threeBet: 0.55, callPre: 0.38, valueBet: 0.5, raiseAt: 0.74, margin: 0.0, bluff: 0.2, sizes: [66, 75, 100, 125], openX: [3, 3.5, 4] },
  station: { open: 0.5, limp: 0.16, threeBet: 0.8, callPre: 0.22, valueBet: 0.7, raiseAt: 0.9, margin: -0.1, bluff: 0.02, sizes: [33, 50], openX: [2.5, 3] },
  balanced: { open: 0.38, limp: 0.3, threeBet: 0.64, callPre: 0.4, valueBet: 0.58, raiseAt: 0.82, margin: 0.02, bluff: 0.09, sizes: [33, 50, 66, 75], openX: [2.5, 3, 3.5] },
};

const RANK_POINTS = { A: 10, K: 8, Q: 7, J: 6, T: 5, 9: 4.5, 8: 4, 7: 3.5, 6: 3, 5: 2.5, 4: 2, 3: 1.5, 2: 1 };
const RANKS = '23456789TJQKA';
const SHORT_STACK_BB = 12;
const MIN_THINK_MS = 500;
const MAX_THINK_MS = 3000;
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function chenScore(hole) {
  const [a, b] = hole.map((c) => c[0]).sort((x, y) => RANKS.indexOf(y) - RANKS.indexOf(x));
  let score = RANK_POINTS[a];
  if (a === b) return Math.max(5, score * 2);
  if (hole[0][1] === hole[1][1]) score += 2;
  const gap = RANKS.indexOf(a) - RANKS.indexOf(b) - 1;
  score -= gap <= 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
  if (gap <= 1 && RANKS.indexOf(a) < RANKS.indexOf('Q')) score += 1;
  return Math.ceil(score);
}

// Equity against random hands, thinned for the number of opponents still in.
function postflopStrength(hole, board, opponents) {
  const known = new Set([...hole, ...board]);
  const rest = makeDeck().filter((c) => !known.has(c));
  const samples = board.length === 3 ? 2 : 3;
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const a = rest.splice(Math.floor(Math.random() * rest.length), 1)[0];
    const b = rest.splice(Math.floor(Math.random() * rest.length), 1)[0];
    sum += equity({ me: hole, villain: [a, b] }, board).me / 100;
    rest.push(a, b);
  }
  return Math.pow(sum / samples, 1 + 0.6 * (opponents - 1));
}

export function strengthOf(hole, board, opponents) {
  if (board.length === 0) return clamp((chenScore(hole) + 1) / 19, 0, 1);
  return postflopStrength(hole, board, Math.max(1, opponents));
}

export function describeHole(hole) {
  const names = { A: 'ace', K: 'king', Q: 'queen', J: 'jack', T: 'ten', 9: 'nine', 8: 'eight', 7: 'seven', 6: 'six', 5: 'five', 4: 'four', 3: 'three', 2: 'two' };
  const [a, b] = hole.map((c) => c[0]).sort((x, y) => RANKS.indexOf(y) - RANKS.indexOf(x));
  if (a === b) return `Pocket ${names[a]}s`;
  const cap = names[a][0].toUpperCase() + names[a].slice(1);
  return `${cap}-${names[b]} ${hole[0][1] === hole[1][1] ? 'suited' : 'offsuit'}`;
}

export function handLine(hole, board) {
  return board.length >= 3 ? evaluate([...hole, ...board]).name : describeHole(hole);
}

// Round down to a multiple of the small blind and keep inside the legal raise range.
function raiseTo(legal, sb, wanted) {
  let to = wanted - (wanted % sb);
  if (to < legal.minRaiseTo) to = legal.minRaiseTo;
  if (to > legal.maxRaiseTo) to = legal.maxRaiseTo;
  if (to * 10n >= legal.maxRaiseTo * 8n) to = legal.maxRaiseTo;
  return to;
}

function potFraction(pct, base, pot) {
  return base + (pot * BigInt(pct)) / 100n;
}

// ctx: { hand, seat, legal, hole, style, late, opponents }
// Returns { action: { type, amount? }, think } with think in milliseconds at Normal speed.
export function decide(ctx) {
  const { hand, legal, hole, style, late, opponents } = ctx;
  const st = STYLE[style];
  const { bigBlind: bb, smallBlind: sb } = hand.table.config;
  const board = hand.board;
  const stack = hand.table.seats[ctx.seat].stack;
  const pot = legal.pot;
  const call = legal.callAmount;
  const facing = call > 0n;
  const preflop = board.length === 0;
  const s = clamp(strengthOf(hole, board, opponents) + (late ? 0.03 : 0), 0, 1);
  const roll = Math.random();
  const odds = facing ? Number((call * 1000n) / (pot + call)) / 1000 : 0;
  let action;
  let need = odds + st.margin;

  const fold = () => ({ type: legal.canCheck ? 'check' : 'fold' });
  const callOrCheck = () => (facing ? { type: 'call' } : { type: 'check' });
  const raise = (to) => (legal.canRaise ? { type: 'raise', amount: raiseTo(legal, sb, to) } : callOrCheck());
  const shortBB = Number((stack * 10n) / bb) / 10;

  if (preflop && shortBB <= SHORT_STACK_BB && legal.canRaise) {
    action = s > st.open + 0.08 || (roll < st.bluff && s > 0.25) ? raise(legal.maxRaiseTo) : s > st.callPre + 0.2 && facing ? { type: 'call' } : fold();
    need = st.callPre;
  } else if (preflop) {
    const raised = hand.currentBet > bb;
    if (!raised) {
      const limpers = Number(hand.currentBet > 0n ? (hand.streetBets.filter((b) => b === bb).length) : 0);
      const openTo = BigInt(Math.round(pick(st.openX) * 10)) * bb / 10n + BigInt(Math.max(0, limpers - 1)) * bb;
      const open = s >= st.open + (late ? 0 : 0.04) || roll < st.bluff * 0.5;
      action = open ? raise(openTo) : legal.canCheck ? { type: 'check' } : s >= st.limp ? { type: 'call' } : { type: 'fold' };
      need = st.limp;
    } else {
      const pressure = Math.min(0.25, Number(call / bb) * 0.012);
      need = st.callPre + pressure;
      if (s >= st.threeBet || (roll < st.bluff * 0.6 && s > 0.25)) action = raise(hand.currentBet * 3n);
      else action = s >= need ? { type: 'call' } : { type: 'fold' };
    }
  } else if (!facing) {
    const size = pick(st.sizes);
    if (s >= st.valueBet + (roll - 0.5) * 0.1) action = raise(potFraction(size, 0n, pot));
    else if (roll < st.bluff && opponents <= 2) action = raise(potFraction(pick([33, 50, 66]), 0n, pot));
    else action = { type: 'check' };
  } else if (s >= st.raiseAt && legal.canRaise) {
    action = s > 0.96 && roll < 0.4 ? raise(legal.maxRaiseTo) : raise(hand.currentBet + potFraction(pick(st.sizes), 0n, pot + call));
  } else if (roll < st.bluff * 0.3 && legal.canRaise && opponents <= 2) {
    action = raise(hand.currentBet + potFraction(66, 0n, pot + call));
  } else {
    action = s >= need ? { type: 'call' } : { type: 'fold' };
  }
  if (action.type === 'call' && !facing) action = { type: 'check' };
  if (action.type === 'fold' && legal.canCheck) action = { type: 'check' };
  return { action, think: thinkTime(action, { s, need, call, pot, preflop, stack }, style) };
}

// Each style has its own rhythm. scale stretches the base time; bigExtra adds time on a big decision (a big bet to face or an
// all-in); steady swaps the base time for a fixed beat with little jitter, so the player can hear the opponent's tempo.
const TEMPO = {
  aggressive: { scale: 0.55, bigExtra: 0 },
  loose: { scale: 0.72, bigExtra: 0 },
  balanced: { scale: 1.1, bigExtra: 0 },
  tight: { scale: 1.35, bigExtra: 1200 },
  station: { steady: { base: 1750, jitter: 300, bigExtra: 450 } },
};

// Snap folds and free checks; longer when facing a big bet, longest before a call or raise all-in.
function thinkTime(action, { s, need, call, pot, stack }, style) {
  const jitter = Math.random();
  const bet = Number((call * 100n) / (pot + 1n)) / 100;
  const big = clamp(bet - 0.5, 0, 1);
  const allIn = call >= stack || (action.type === 'raise' && action.amount >= stack);
  const tempo = TEMPO[style] || TEMPO.balanced;
  const weight = Math.max(big, allIn ? 1 : 0);
  if (tempo.steady) {
    const { base, jitter: spread, bigExtra } = tempo.steady;
    return clamp(base + jitter * spread + weight * bigExtra, MIN_THINK_MS, MAX_THINK_MS);
  }
  let ms;
  if (action.type === 'check') ms = 500 + jitter * 500;
  else if (action.type === 'fold') ms = 500 + jitter * 400 + big * 900;
  else {
    const closeness = 1 - Math.min(1, Math.abs(s - need) * 3.5);
    ms = 900 + big * 900 + closeness * 500 + jitter * 400 + (action.type === 'raise' ? 300 : 0) + (allIn ? 700 : 0);
  }
  return clamp(ms * tempo.scale + weight * tempo.bigExtra, MIN_THINK_MS, MAX_THINK_MS);
}

export const CHAT = {
  win: ['nh', 'wp', 'gg', 'nice one', 'wp!'],
  thanks: ['ty', 'ty!', 'thanks'],
  badBeat: ['sigh.', 'of course.', 'no ace. sure.', 'river again?', 'ugh.'],
  hello: ['gl all', 'hi', 'gl'],
  potWon: ['ty', 'gg', 'ty!', 'thanks'],
  potLost: ['nh', 'gg', 'wp', 'nice one', 'well played'],
  allIn: ['wow', 'good luck', 'brave'],
  heroWin: ['nh', 'nice hand'],
};

export const wholeTel = (n) => BigInt(n) * TEL;
