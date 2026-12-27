"use client";

import type { HandResultSeat, HandResultView } from "@telcoinpoker/shared";
import { useEffect, useRef, useState } from "react";
import type { TableSettings } from "../../lib/table/settings";
import { CHOICE_HOLD_MS } from "../../lib/table/useHeldTable";
import { cardName, CardText } from "./CardFace";
import styles from "./Table.module.css";
import { useTurnClock } from "./turnClock";

/** Returns false when the message could not be sent. */
export type ShowHandler = (handId: string, cards: [boolean, boolean]) => boolean | void;

/** My row, when the table lets me choose what to show: not after a void, and only on a server that has muck and show. */
function myChoice(result: HandResultView | null, mySeat: number | null): (HandResultSeat & { hole: [number, number]; shown: [boolean, boolean] }) | null {
  const row = result === null || result.voided ? undefined : result.seats.find((s) => s.seat === mySeat);
  return row?.hole != null && row.shown !== undefined ? { ...row, hole: row.hole, shown: row.shown } : null;
}

/** True while I am asked to show or muck a live hand and have not shown it. Never with "Always muck" or "Always show". `mySeat` is the seat of my row in this result. */
export function choiceOpen(result: HandResultView | null, mySeat: number | null, mode: TableSettings["afterHand"]): boolean {
  const mine = myChoice(result, mySeat);
  return mode === "ask" && mine !== null && !mine.folded && !mine.shown[0] && !mine.shown[1];
}

/** How long the finished hand stays with the choice, as a line that runs out. Without motion it is not drawn. */
function ChoiceBar() {
  const [endsAt] = useState(() => Date.now() + CHOICE_HOLD_MS);
  return <div className={styles.choiceBar} style={useTurnClock(endsAt, CHOICE_HOLD_MS)} data-testid="choice-bar" aria-hidden="true" />;
}

/** "Always muck": tells the table once per hand, so that it does not wait for me. */
export function useAutoMuck(result: HandResultView | null, mySeat: number | null, on: boolean, onShow: ShowHandler): void {
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (!on || result === null || !choiceOpen(result, mySeat, "ask") || sent.current === result.handId) return;
    if (onShow(result.handId, [false, false]) !== false) sent.current = result.handId;
  }, [result, mySeat, on, onShow]);
}

/** "Always show": sends my hand to the table once per hand, unless I folded it or it lies face up already. */
export function useAutoShow(result: HandResultView | null, mySeat: number | null, on: boolean, onShow: ShowHandler): void {
  const sent = useRef<string | null>(null);
  useEffect(() => {
    const mine = myChoice(result, mySeat);
    if (!on || result === null || mine === null || mine.folded || mine.shown.every(Boolean) || sent.current === result.handId) return;
    if (onShow(result.handId, [true, true]) !== false) sent.current = result.handId;
  }, [result, mySeat, on, onShow]);
}

/** After a hand: show both cards, one of them, or muck. Mucking turns nothing, because cards stay down until their player shows them; it only tells the table not to wait. */
export function ShowCards({ result, mySeat, mode, onShow }: { result: HandResultView; /** The seat of my row in this result. */ mySeat: number | null; mode: TableSettings["afterHand"]; onShow: ShowHandler }) {
  const [mucked, setMucked] = useState(false);
  const mine = myChoice(result, mySeat);
  if (mine === null) return null;
  const { hole, shown } = mine;
  const none = !shown[0] && !shown[1];
  if (shown[0] && shown[1]) return <p className={`t-small c-2 a-rise ${styles.cardChoiceNote}`} data-testid="cards-shown">The table sees your hand.</p>;
  if (none && (mucked || mode === "muck")) return <p className={`t-small c-2 a-rise ${styles.cardChoiceNote}`} data-testid="cards-mucked">Your hand is mucked.</p>;
  const show = (cards: [boolean, boolean]): void => void onShow(result.handId, cards);
  return (
    <div className={`${styles.showCards} a-rise`} role="group" aria-label="Your cards" data-testid="show-cards" data-keeps-result="">
      {none ? (
        <button type="button" className="tp-btn small" onClick={() => show([true, true])} data-testid="show-both">
          Show both
        </button>
      ) : null}
      {hole.map((card, i) =>
        shown[i] ? null : (
          <button key={card} type="button" className="tp-btn small" aria-label={`Show the ${cardName(card)}`} onClick={() => show([i === 0, i === 1])} data-testid={`show-card-${i}`}>
            Show <CardText card={card} />
          </button>
        ),
      )}
      {none ? (
        <button type="button" className="tp-btn small quiet" onClick={() => { setMucked(true); show([false, false]); }} data-testid="muck">
          Muck
        </button>
      ) : null}
      {choiceOpen(result, mySeat, mode) ? <ChoiceBar /> : null}
    </div>
  );
}
