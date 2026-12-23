"use client";

import { parseWeiString, type TableRulesView } from "@telcoinpoker/shared";
import { useRef, useState, type ReactNode } from "react";
import { parseAmount, parseAmountMessage } from "../../lib/parseTel";
import { amountLabel, exactLabel, exactText, toDecimal } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import { FEE_EXPLANATION, feeText } from "../../lib/table/fee";
import styles from "./Table.module.css";
import { useDialogFocus } from "./useDialogFocus";

export interface SitPanelProps {
  seat: number;
  rules: TableRulesView;
  /** The lobby balance, or null while it is unknown. */
  lobby: bigint | null;
  onConfirm: (seat: number, wei: bigint) => void;
  onCancel: () => void;
  onOpenCashier: () => void;
  /** The table service has not accepted the session key yet: nothing can be sent. */
  keyPending?: boolean;
  /** The rest is for a sheet that buys in with other words (the top-up popup). Absent: the sit sheet. */
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  startWith?: bigint;
  /** What the second button does, when it is not what Escape and the backdrop do. */
  onDecline?: () => void;
  testIds?: { panel: string; confirm: string; cancel: string };
  /** Shown above the buttons. */
  children?: ReactNode;
}

const SIXTY_BB = 60n;
export const KEY_WAIT_TEXT = "Connecting your session key…";

/** The buy-in sheet over the dimmed table (UI-DESIGN 9.4). It needs no wallet pop-up: the session key signs it. */
export function SitPanel({ seat, rules, lobby, onConfirm, onCancel, onOpenCashier, keyPending = false, title = `Sit at seat ${seat + 1}`, confirmLabel = "Sit here", cancelLabel = "Cancel", startWith, onDecline, testIds, children }: SitPanelProps) {
  const min = parseWeiString(rules.minBuyIn);
  const max = parseWeiString(rules.maxBuyIn);
  const bigBlind = parseWeiString(rules.bigBlind);
  const [text, setText] = useState(toDecimal(startWith ?? min));
  const [error, setError] = useState<string | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialogFocus(sheetRef, onCancel);
  const parsed = parseAmount(text);
  const shortfall = parsed.ok && lobby !== null && parsed.wei > lobby ? parsed.wei - lobby : 0n;
  const sixty = bigBlind * SIXTY_BB < min ? min : bigBlind * SIXTY_BB > max ? max : bigBlind * SIXTY_BB;

  function confirm(): void {
    if (!parsed.ok) return setError(parseAmountMessage(parsed.reason));
    if (parsed.wei < min || parsed.wei > max) return setError(`The buy-in must be from ${exactText(min)} to ${exactText(max)} ${unitName()}.`);
    setError(null);
    onConfirm(seat, parsed.wei);
  }

  return (
    <div className={styles.backdrop} onClick={onCancel} data-testid="sit-backdrop">
      <div ref={sheetRef} className={`tp-panel-raised ${styles.sheet}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} data-testid={testIds?.panel ?? "sit-panel"}>
        <h2 className="t-h3">{title}</h2>
        <div className="tp-field">
          <label htmlFor="sit-amount">
            Buy-in ({unitName()}, {exactText(min)} to {exactText(max)}), from your lobby balance
          </label>
          <input id="sit-amount" className="tp-input t-num" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} data-testid="sit-amount" />
        </div>
        <div className={styles.quick}>
          <button type="button" className="tp-preset" onClick={() => setText(toDecimal(min))}>
            Min
          </button>
          <button type="button" className="tp-preset" onClick={() => setText(toDecimal(sixty))}>
            60 BB
          </button>
          <button type="button" className="tp-preset" onClick={() => setText(toDecimal(max))}>
            Max
          </button>
        </div>
        {feeText(rules) ? (
          <p className="t-small c-2" data-testid="sit-hand-fee">
            {feeText(rules)}. {FEE_EXPLANATION}
          </p>
        ) : null}
        <p className="t-small c-2">Lobby balance: {lobby === null ? "..." : amountLabel(lobby)}</p>
        {shortfall > 0n ? (
          <p className="t-small c-amber" role="status" data-testid="sit-shortfall">
            Your lobby balance is {exactLabel(shortfall)} short. Add {unitName()} in the cashier first.{" "}
            <button type="button" className="tp-btn small" onClick={onOpenCashier} data-testid="sit-open-cashier">
              Open the cashier
            </button>
          </p>
        ) : null}
        {children}
        <div className={styles.inline}>
          <button type="button" className="tp-btn primary" onClick={confirm} disabled={keyPending} data-testid={testIds?.confirm ?? "sit-confirm"}>
            {confirmLabel}
          </button>
          <button type="button" className="tp-btn quiet" onClick={onDecline ?? onCancel} data-testid={testIds?.cancel}>
            {cancelLabel}
          </button>
        </div>
        {keyPending ? (
          <p className="t-small c-2" role="status">
            {KEY_WAIT_TEXT}
          </p>
        ) : null}
        {error ? (
          <p className="c-coral t-small" role="alert" data-testid="sit-error">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
