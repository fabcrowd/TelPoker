"use client";

import { parseWeiString, tournamentStartStack, type TableRulesView } from "@telcoinpoker/shared";
import { useRef } from "react";
import { amountLabel, exactLabel } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import { KEY_WAIT_TEXT } from "../table/SitPanel";
import styles from "../table/Table.module.css";
import { useDialogFocus } from "../table/useDialogFocus";

export const LEAVING_TEXT = "If you leave, you take the chips you still have and you are out.";

/** A tournament's buy-in: everybody pays the same, so there is nothing to choose. */
export function TournamentBuyIn({ seat, rules, lobby, keyPending, onConfirm, onCancel, onOpenCashier }: {
  seat: number;
  rules: TableRulesView;
  lobby: bigint | null;
  keyPending: boolean;
  onConfirm: (seat: number, wei: bigint) => void;
  onCancel: () => void;
  onOpenCashier: () => void;
}) {
  const stack = tournamentStartStack(parseWeiString(rules.minBuyIn));
  const shortfall = lobby !== null && stack > lobby ? stack - lobby : 0n;
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialogFocus(sheetRef, onCancel);
  const title = `Sit at seat ${seat + 1}`;
  return (
    <div className={styles.backdrop} onClick={onCancel} data-testid="sit-backdrop">
      <div ref={sheetRef} className={`tp-panel-raised ${styles.sheet}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} data-testid="sit-panel">
        <h2 className="t-h3">{title}</h2>
        <p>
          Buy-in <strong>{amountLabel(stack)}</strong>, the same for everyone, from your lobby balance.
        </p>
        <p className="t-small c-2">Lobby balance: {lobby === null ? "..." : amountLabel(lobby)}</p>
        {shortfall > 0n ? (
          <p className="t-small c-amber" role="status" data-testid="sit-shortfall">
            Your lobby balance is {exactLabel(shortfall)} short. Add {unitName()} in the cashier first.{" "}
            <button type="button" className="tp-btn small" onClick={onOpenCashier} data-testid="sit-open-cashier">
              Open the cashier
            </button>
          </p>
        ) : null}
        <p className="t-small" data-testid="sit-leaving">
          {LEAVING_TEXT}
        </p>
        <div className={styles.inline}>
          <button type="button" className="tp-btn primary" onClick={() => onConfirm(seat, stack)} disabled={keyPending} data-testid="sit-confirm">
            Sit here
          </button>
          <button type="button" className="tp-btn quiet" onClick={onCancel}>
            Cancel
          </button>
        </div>
        {keyPending ? (
          <p className="t-small c-2" role="status">
            {KEY_WAIT_TEXT}
          </p>
        ) : null}
      </div>
    </div>
  );
}
