import type { PageSnap } from "./snapshot.js";

const BOARD_CARDS = 5;
const ADDRESS = /0x[0-9a-fA-F]{40}/;

/**
 * What a page must never show. Every card on a page sits in the board, the player's own hole, the result panel, or (after
 * a hand's result) an opponent's revealed hand at its seat; a spectator has no hole at all and no wallet address; a result
 * panel never belongs to the hand still being played.
 *
 * A revealed card is allowed only when it carries the hand id of a hand whose result this page has already received
 * (`receivedResults`; by default the hand of the result panel it shows) and that hand is not the hand in play.
 *
 * One exception (PLAN 3.12 "Show and muck"): in an all-in hand that nobody can bet in any more the live hands are tabled before the
 * settle. The page must show what makes that true: the whole board, no turn, no folded seat among the tabled ones, and at
 * most one player of the tabled hands (and the page's own) who is not all in.
 *
 * The page holds a finished hand on the felt while its result sequence plays, so its hand number can name a hand the chain
 * has already settled. `openOnChain` is the hand the chain had open when it was read AFTER the snapshot was taken: a hand
 * counts as "in play" only if it is that hand. Left undefined (chain not read), every hand the page shows counts as in play.
 */
export function privacyViolations(
  label: string, snap: PageSnap, spectator: boolean, receivedResults: ReadonlySet<string> = defaultReceived(snap), openOnChain?: string | null,
): string[] {
  const out: string[] = [];
  const stray = snap.cards.filter((c) => c.area === "other");
  if (stray.length > 0) out.push(`${label}: ${stray.length} card(s) outside the board, own hole, result panel and revealed hands`);
  const shown = snap.hand !== null && snap.hand !== "none" ? snap.hand : null;
  const running = shown !== null && (openOnChain === undefined || openOnChain === shown) ? shown : null;
  const atSeats = new Set(snap.cards.filter((c) => c.area === "revealed" && c.revealedHand === shown).map((c) => c.seat));
  const live = snap.seats.filter((s) => atSeats.has(s.n) || (s.mine && !s.folded && snap.cards.some((c) => c.area === "own")));
  const closed = live.length > 1 && live.every((s) => !s.folded) && live.filter((s) => !s.allIn).length <= 1;
  const tabled = !snap.turnSeat && closed && snap.cards.filter((c) => c.area === "board").length === BOARD_CARDS;
  for (const c of snap.cards.filter((card) => card.area === "revealed")) {
    if (tabled && c.revealedHand !== null && c.revealedHand === shown) continue;
    if (c.revealedHand === null) out.push(`${label}: a card at a seat is shown without a revealed-hand id`);
    else if (c.revealedHand === running) out.push(`${label}: a revealed card of hand ${c.revealedHand} is shown while that hand is still running`);
    else if (!receivedResults.has(c.revealedHand)) out.push(`${label}: a revealed card of hand ${c.revealedHand} is shown, but this page has not received that hand's result`);
  }
  if (spectator) {
    if (snap.cards.some((c) => c.area === "own")) out.push(`${label}: the spectator page shows hole cards`);
    if (ADDRESS.test(snap.bodyText)) out.push(`${label}: the spectator page shows a wallet address`);
  }
  if (running !== null && snap.resultHand === running && snap.cards.some((c) => c.area === "result")) {
    out.push(`${label}: the result panel of hand ${running} (with cards) is shown while that hand is still running`);
  }
  return out;
}

/** The hands whose result a page has received: the one its result panel shows plus every result frame the runner saw on its game channel. */
export function receivedResultsOf(snap: PageSnap, frames: readonly { handId: string }[] = []): ReadonlySet<string> {
  return new Set([...defaultReceived(snap), ...frames.map((f) => f.handId)]);
}

function defaultReceived(snap: PageSnap): ReadonlySet<string> {
  return new Set(snap.resultHand === null ? [] : [snap.resultHand]);
}

/** Own hole cards seen on a player's page: two cards and a matching commitment. */
export function holeSeen(snap: PageSnap): boolean {
  return snap.cards.filter((c) => c.area === "own").length === 2 && snap.commitmentOk && snap.ownHoleCheck === "match";
}
