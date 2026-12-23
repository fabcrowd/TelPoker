import type { Page } from "@playwright/test";

/** Everything the orchestrator reads from a table page, in one round trip. Plain text of the page only. */
export interface SeatSnap {
  n: number;
  mine: boolean;
  turn: boolean;
  occupied: boolean;
  /** The seat carries the BOT tag. */
  bot: boolean;
  stackText: string | null;
  /** The exact confirmed stack in wei (the page's data-wei); the text may be mid-count. Null when the page has no such attribute. */
  stackWei: string | null;
  betText: string | null;
  allIn: boolean;
  folded: boolean;
  leaving: boolean;
  canSit: boolean;
  pending: boolean;
  text: string;
}

export interface CardSnap {
  value: number;
  /** "revealed" is a card inside a seat's seat-N-revealed box; any other place is "other". */
  area: "own" | "board" | "result" | "revealed" | "other";
  /** The hand id of the card's data-revealed-hand attribute, if it has one. */
  revealedHand: string | null;
  /** The seat a revealed card lies at; null anywhere else. */
  seat: number | null;
}

export interface PageSnap {
  state: string | null;
  hand: string | null;
  pot: string | null;
  /** The exact confirmed pot in wei (the page's data-wei), or null when the page has none. */
  potWei: string | null;
  turnSeat: string | null;
  turnText: string | null;
  tableStatus: string | null;
  halted: boolean;
  notice: string | null;
  /** fold, check, call and raise are the action bar's own buttons (act-*), never the pre-action buttons (pre-*). */
  bar: { fold: boolean; check: boolean; call: boolean; raise: boolean; raiseHint: string | null; callText: string | null; pending: boolean; disabled: boolean };
  /** A pre-action button is on the page (the player is waiting for the turn). */
  preActions: boolean;
  /** The decision of the session-key prompt, or null when the page has none. The prompt may be hidden behind the open cashier. */
  keyPrompt: string | null;
  /** The session-key prompt is on screen. (Film mode reads it.) */
  keyPromptVisible: boolean;
  /** The labels of the cashier's Add TEL, Withdraw and Renew buttons, joined; null when the cashier is not on the page. (Film mode reads it.) */
  cashierLabel: string | null;
  /** A pre-action is queued ("Queued: ..."). (Film mode reads it.) */
  preQueued: boolean;
  /** The hand log panel is open. (Film mode reads it.) */
  logOpen: boolean;
  /** Parts of the page the film waits for: the receipt chip on the felt, the compact hand log, the odds line ("to call"), the hero's turn band. */
  receiptChip: boolean;
  compactLog: boolean;
  toCall: boolean;
  heroTurn: boolean;
  /** A seat shows "Sitting down..." (the sit was sent and the table has not confirmed it). */
  sitting: boolean;
  actError: string | null;
  ownHoleCheck: string | null;
  commitmentOk: boolean;
  commitmentWarning: boolean;
  seats: SeatSnap[];
  cards: CardSnap[];
  resultHand: string | null;
  resultPayouts: string[];
  verifyOk: string | null;
  walletText: string | null;
  lobbyText: string | null;
  txStatuses: string[];
  sitPanel: boolean;
  bodyText: string;
}

// Plain JavaScript run in the page. It is a string, not a function, so no bundler helper is injected into it.
const SNAPSHOT_JS = `(() => {
  const q = (id) => document.querySelector('[data-testid="' + id + '"]');
  const text = (id) => { const e = q(id); return e ? e.textContent : null; };
  const attr = (id, a) => { const e = q(id); return e ? e.getAttribute(a) : null; };
  const seats = [];
  for (let n = 0; n < 9; n++) {
    const e = q('seat-' + n);
    if (!e) break;
    const t = e.textContent || '';
    seats.push({
      n, mine: e.getAttribute('data-mine') === 'true', turn: e.getAttribute('data-turn') === 'true',
      occupied: !!q('seat-' + n + '-stack'), bot: !!q('seat-' + n + '-bot'), stackText: text('seat-' + n + '-stack'), stackWei: attr('seat-' + n + '-stack', 'data-wei'), betText: text('seat-' + n + '-bet'),
      allIn: t.includes('All in'), folded: t.includes('Folded'), leaving: t.includes('Leaving'),
      canSit: !!q('sit-here-' + n), pending: !!q('seat-' + n + '-pending'), text: t,
    });
  }
  const cards = [...document.querySelectorAll('[data-card]')].map((c) => ({
    value: Number(c.getAttribute('data-card')),
    area: c.closest('[data-testid="own-hole"]') ? 'own' : c.closest('[data-testid="board"]') ? 'board' : c.closest('[data-testid="result-panel"]') ? 'result'
      : c.closest('[data-testid^="seat-"][data-testid$="-revealed"]') ? 'revealed' : 'other',
    revealedHand: c.getAttribute('data-revealed-hand'),
    seat: ((e) => e ? Number(e.getAttribute('data-testid').split('-')[1]) : null)(c.closest('[data-testid^="seat-"][data-testid$="-revealed"]')),
  }));
  const actBtn = (id) => q(id);
  const actButtons = ['act-fold', 'act-check', 'act-call', 'act-raise'].map(actBtn).filter((b) => b);
  const bar = q('action-bar');
  const raise = q('act-raise-amount');
  return {
    state: attr('connection-state', 'data-state'), hand: text('hand-number'), pot: text('pot'), potWei: attr('pot', 'data-wei'),
    turnSeat: attr('turn-indicator', 'data-seat'), turnText: text('turn-indicator'),
    tableStatus: attr('table-view', 'data-status'), halted: !!q('table-halted'), notice: text('table-notice'),
    bar: { fold: !!q('act-fold'), check: !!q('act-check'), call: !!q('act-call'), raise: !!q('act-raise'),
      raiseHint: raise ? raise.getAttribute('placeholder') : null, callText: text('act-call'),
      pending: !!bar && bar.getAttribute('data-pending') === 'true', disabled: actButtons.some((b) => b.disabled) },
    preActions: !!q('pre-actions'), preQueued: !!q('pre-queued'),
    cashierLabel: q('cashier') ? ['add-tel-button', 'withdraw-button', 'renew-session-key'].map((id) => text(id) || '').join(' | ') : null,
    logOpen: attr('action-log-toggle', 'aria-expanded') === 'true',
    receiptChip: !!q('receipt-chip'), compactLog: !!q('compact-log'), toCall: !!q('to-call'), heroTurn: !!q('hero-turn'), keyPrompt: attr('session-key-prompt', 'data-decision'),
    keyPromptVisible: !!q('session-key-prompt') && getComputedStyle(q('session-key-prompt')).display !== 'none', sitting: [0, 1, 2, 3, 4, 5, 6, 7, 8].some((n) => !!q('seat-' + n + '-sitting')),
    actError: text('act-error'), ownHoleCheck: attr('own-hole', 'data-check'),
    commitmentOk: !!q('commitment-ok'), commitmentWarning: !!q('commitment-warning'),
    seats, cards, resultHand: attr('result-panel', 'data-hand'),
    resultPayouts: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => text('result-payout-' + n)).filter((v) => v !== null),
    verifyOk: attr('verify-result', 'data-ok'), walletText: text('wallet-balance'), lobbyText: text('lobby-balance'),
    txStatuses: [...document.querySelectorAll('[data-testid="tx-row"]')].map((r) => r.getAttribute('data-status') || ''),
    sitPanel: !!q('sit-panel'), bodyText: document.body.innerText,
  };
})()`;

export async function snapshotOf(page: Page): Promise<PageSnap> {
  return (await page.evaluate(SNAPSHOT_JS)) as PageSnap;
}

/** The number in "Stack 2,000 chips" or "2,000", without separators, to compare with what the page should write. */
export function amountOfText(text: string | null): string | null {
  if (text === null) return null;
  const match = /-?[0-9][0-9,]*(\.[0-9]+)?/.exec(text);
  return match === null ? null : match[0].replace(/,/g, "");
}

/**
 * Pure: an amount of the page in wei, from the `data-wei` of the element with the test id: the confirmed chain value. The
 * visible text is never read for money: it may be mid-count, and while a finished hand is held it counts toward the payout.
 */
export function weiFromPage(dataWei: string | null): bigint | null {
  return dataWei !== null && /^[0-9]+$/.test(dataWei) ? BigInt(dataWei) : null;
}

export const stackWeiOf = (seat: SeatSnap): bigint | null => weiFromPage(seat.stackWei);
export const potWeiOf = (snap: PageSnap): bigint | null => weiFromPage(snap.potWei);

/** The hand number a page shows, or null when it shows none. One light read, safe to call while the page is busy. */
export async function handNumberOf(page: Page): Promise<string | null> {
  const text = (await page.evaluate("(() => { const e = document.querySelector('[data-testid=hand-number]'); return e ? e.textContent : null; })()")) as string | null;
  return text === null || text === "none" || text.trim() === "" ? null : text;
}
