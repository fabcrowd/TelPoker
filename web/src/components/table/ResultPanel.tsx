"use client";

import { parseWeiString, type HandResultSeat, type HandResultView } from "@telcoinpoker/shared";
import { useState } from "react";
import { unitText } from "../../lib/table/amounts";
import { uncalledReturn } from "../../lib/table/heldResult";
import { cardsOnTable, wholeHandShown, type TableCards } from "../../lib/table/shownCards";
import { unitName } from "../../lib/unit";
import type { DeckVerdict } from "../../lib/table/verifyDeck";
import { CardFace } from "./CardFace";
import { BotTag } from "../BotTag";
import styles from "./Table.module.css";

/** The receipt after the hand (UI-DESIGN 5.9): board, shown hands, payouts, rake and the Verify button. */
export function ResultPanel({ result, mySeat = null, onVerify }: { result: HandResultView; mySeat?: number | null; onVerify: (() => Promise<DeckVerdict>) | null }) {
  const [allCards, setAllCards] = useState(false);
  const faceUp = (s: HandResultSeat): TableCards | null => (allCards || s.seat === mySeat ? s.hole : s.hole === null ? null : (cardsOnTable(s) ?? [null, null]));
  const hidden = result.seats.some((s) => s.seat !== mySeat && s.hole !== null && !wholeHandShown(s));
  const hasFees = result.seats.some((s) => s.handFee !== undefined);
  const uncalled = uncalledReturn(result);
  const uncalledName = result.seats.find((s) => s.seat === uncalled?.seat)?.username;
  const [verdict, setVerdict] = useState<DeckVerdict | null>(null);
  const [busy, setBusy] = useState(false);

  async function verify(): Promise<void> {
    if (!onVerify) return;
    setBusy(true);
    setVerdict(await onVerify());
    setBusy(false);
  }

  return (
    <section className={`tp-panel-raised ${styles.section} a-rise`} data-testid="result-panel" data-hand={result.handId} aria-label="Hand receipt">
      <h2 className="t-h3">{result.voided ? `Hand ${result.handId} was voided` : `Hand ${result.handId} receipt`}</h2>
      <div className={styles.receiptCards}>
        {result.board.map((c, i) => (
          <CardFace key={i} card={c} />
        ))}
      </div>
      <table className={styles.receiptTable}>
        <thead>
          <tr>
            <th scope="col">Player</th>
            <th scope="col">Cards</th>
            <th scope="col">In</th>
            <th scope="col">Payout</th>
            {hasFees ? <th scope="col">Hand fee</th> : null}
          </tr>
        </thead>
        <tbody>
          {result.seats.map((s) => (
            <tr key={s.seat} data-testid={`result-seat-${s.seat}`}>
              <td>
                {s.username}
                {s.bot ? <BotTag /> : null}
                {s.folded ? " (folded)" : ""}
              </td>
              <td>
                <span className={styles.receiptCards}>{faceUp(s)?.map((c, i) => <CardFace key={i} card={c} />) ?? "-"}</span>
              </td>
              <td className="t-num">{unitText(s.committed)}</td>
              <td className="t-num" data-testid={`result-payout-${s.seat}`}>
                {unitText(uncalled?.seat === s.seat ? parseWeiString(s.payout) - uncalled.amount : s.payout)}
              </td>
              {hasFees ? (
                <td className="t-num" data-testid={`result-fee-${s.seat}`}>
                  {unitText(s.handFee ?? "0")}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
      {hidden ? (
        <button type="button" className="tp-btn small quiet" aria-pressed={allCards} onClick={() => setAllCards((on) => !on)} data-testid="show-all-cards" title="Every hand is public on the chain once it has settled.">
          {allCards ? "Hide mucked cards" : "Show mucked cards"}
        </button>
      ) : null}
      {uncalled ? (
        <p className="t-small c-2" data-testid="result-uncalled">
          Uncalled bet returned to {uncalledName}: {unitText(uncalled.amount)} {unitName()}. Nobody matched this part of the bet, so it was never in the pot and is not in the payout above.
        </p>
      ) : null}
      <p className="t-small c-2">
        Rake: <span data-testid="result-rake">{unitText(result.rake)}</span> {unitName()}. Settled by the contract.
      </p>
      {result.handFeeTotal !== undefined ? (
        <p className="t-small c-2">
          Hand fee total: <span data-testid="result-fee-total">{unitText(result.handFeeTotal)}</span> {unitName()}. It repays the table's gas and is not rake{result.voided ? "; a voided hand refunds it" : ""}.
        </p>
      ) : null}
      {result.voided ? null : (
        <>
          <button type="button" className="tp-btn chain" onClick={verify} disabled={busy || !onVerify} data-testid="verify-deck">
            {busy ? "Checking..." : "Verify deck"}
          </button>
          {verdict ? (
            <p className={verdict.ok ? "c-mint" : verdict.unavailable ? "c-amber" : "c-coral"} role="status" data-testid="verify-result" data-ok={verdict.ok ? "true" : verdict.unavailable ? "unknown" : "false"}>
              {verdict.message}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
