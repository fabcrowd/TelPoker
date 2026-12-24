"use client";

import type { HandResultSeat, HandResultView } from "@telcoinpoker/shared";
import { useEffect, useRef, useState } from "react";
import type { TableSettings } from "../../lib/table/settings";
import { cardName, CardText } from "./CardFace";
import styles from "./Table.module.css";

/** Returns false when the message could not be sent. */
export type ShowHandler = (handId: string, cards: [boolean, boolean]) => boolean | void;

/** My row, when the table lets me choose what to show: not after a void, and only on a server that has muck and show. */
function myChoice(result: HandResultView | null, mySeat: number | null): (HandResultSeat & { hole: [number, number]; shown: [boolean, boolean] }) | null {
  const row = result === null || result.voided ? undefined : result.seats.find((s) => s.seat === mySeat);
  return row?.hole != null && row.shown !== undefined ? { ...row, hole: row.hole, shown: row.shown } : null;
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

/** After a hand: show both cards, one of them, or muck. Mucking sends nothing, because cards stay down until their player shows them. */
export function ShowCards({ result, mySeat, mode, onShow }: { result: HandResultView; /** The seat of my row in this result. */ mySeat: number | null; mode: TableSettings["afterHand"]; onShow: ShowHandler }) {
  const [mucked, setMucked] = useState(false);
  const mine = myChoice(result, mySeat);
  if (mine === null) return null;
  const { hole, shown } = mine;
  const none = !shown[0] && !shown[1];
  if (shown[0] && shown[1]) return <p className="t-small c-2" data-testid="cards-shown">The table sees your hand.</p>;
  if (none && (mucked || mode === "muck")) return <p className="t-small c-2" data-testid="cards-mucked">Your hand is mucked.</p>;
  const show = (cards: [boolean, boolean]): void => void onShow(result.handId, cards);
  return (
    <div className={styles.showCards} role="group" aria-label="Your cards" data-testid="show-cards" data-keeps-result="">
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
        <button type="button" className="tp-btn small quiet" onClick={() => setMucked(true)} data-testid="muck">
          Muck
        </button>
      ) : null}
    </div>
  );
}
