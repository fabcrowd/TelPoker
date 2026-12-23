"use client";

import type { TableRulesView } from "@telcoinpoker/shared";
import { useState } from "react";
import { clockText } from "../../lib/table/topUp";
import { SitPanel } from "./SitPanel";
import styles from "./Table.module.css";
import { Ticker } from "./Ticker";
import type { TopUp } from "./useTopUp";

const HOLD_TICK_MS = 250;

function HoldClock({ untilMs }: { untilMs: number }) {
  return (
    <Ticker everyMs={HOLD_TICK_MS}>
      {(nowMs) => (
        <span className="t-num" data-testid="top-up-countdown">
          {clockText(untilMs - nowMs)}
        </span>
      )}
    </Ticker>
  );
}

export interface TopUpPanelProps {
  topUp: TopUp;
  rules: TableRulesView;
  lobby: bigint | null;
  onOpenCashier: () => void;
}

/** The "out of chips" popup: the sit sheet with its own words, the held seat's countdown and the auto top up choice. */
export function TopUpPanel({ topUp, rules, lobby, onOpenCashier }: TopUpPanelProps) {
  const [again, setAgain] = useState(topUp.auto);
  if (topUp.hold === null) return null;
  return (
    <SitPanel
      seat={topUp.hold.seat}
      rules={rules}
      lobby={lobby}
      title="You are out of chips"
      confirmLabel="Top up"
      cancelLabel="Leave seat"
      startWith={topUp.amount}
      testIds={{ panel: "top-up-panel", confirm: "top-up-confirm", cancel: "top-up-leave" }}
      onConfirm={(_, wei) => topUp.confirm(wei, again)}
      onCancel={topUp.dismiss}
      onDecline={topUp.leaveSeat}
      onOpenCashier={() => {
        topUp.dismiss();
        onOpenCashier();
      }}
    >
      <p className="t-small c-2">
        Your seat is held for you for <HoldClock untilMs={topUp.hold.untilMs} />. Top up from your lobby balance to keep it, or leave the seat.
      </p>
      <label className={styles.inline}>
        <input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} data-testid="top-up-auto" />
        Auto top up
      </label>
      <span className="t-small c-3">Next time you run out, top up with this amount without asking. You can turn it off in Table settings.</span>
    </SitPanel>
  );
}

/** What stays in the action area: how a top-up stands, or the held seat with the two ways to answer. */
export function TopUpBar({ topUp }: { topUp: TopUp }) {
  return (
    <span className={styles.pickBar}>
      {topUp.status !== null ? (
        <span role="status" data-testid="top-up-status">
          {topUp.status}
        </span>
      ) : null}
      {topUp.hold !== null ? (
        <>
          <span>
            Your seat is held for <HoldClock untilMs={topUp.hold.untilMs} />.
          </span>
          <button type="button" className="tp-btn primary" onClick={topUp.reopen} data-testid="top-up-open">
            Top up
          </button>
          <button type="button" className="tp-btn quiet" onClick={topUp.leaveSeat} data-testid="top-up-leave">
            Leave seat
          </button>
        </>
      ) : null}
    </span>
  );
}
