"use client";

import type { PublicTableState } from "@telcoinpoker/shared";
import { useCallback, useMemo, useState } from "react";
import type { PracticeFrame } from "../../lib/practice";
import { unitText } from "../../lib/table/amounts";
import { eventAnnouncements, announcement } from "../../lib/table/announce";
import type { ActionTracker } from "../../lib/table/actionLog";
import { handName, handTitle } from "../../lib/table/handName";
import { FLAT_QUERY, PHONE_QUERY } from "../../lib/table/layout";
import { resultLines } from "../../lib/table/resultLines";
import type { TableSettings } from "../../lib/table/settings";
import { ActionArea } from "../table/ActionArea";
import { ActionLog } from "../table/ActionLog";
import { useMediaQuery } from "../table/BarStatus";
import { Stage } from "../table/Stage";
import tableStyles from "../table/Table.module.css";
import { AfterHand } from "./AfterHand";
import styles from "./Practice.module.css";
import type { usePracticeGame } from "./usePracticeGame";
import { whyWon } from "./whyWon";

const ignore = (): void => undefined;

/** Who got a new stack at the start of this hand, in one line; empty when nobody did. */
function refillText(view: PracticeFrame): string {
  const names = view.refilled.map((seat) => (seat === view.mySeat ? "You" : view.table.seats.find((s) => s.seat === seat)?.username));
  return names.map((name) => `${name} ran out of chips and got ${unitText(view.table.rules.maxBuyIn)} more.`).join(" ");
}

/** The viewer's hand while it is being played: its name for the band and the hand list. */
function ownHand(view: PracticeFrame): { title: string | null; name: string | null } {
  const { hole, table } = view;
  if (hole === null || table.hand === null) return { title: null, name: null };
  const cards = [...hole.cards, ...table.hand.board];
  return { title: handTitle(cards), name: handName(cards) };
}

interface PracticeRoomProps {
  view: PracticeFrame;
  tracker: ActionTracker;
  handNo: number;
  settings: TableSettings;
  act: ReturnType<typeof usePracticeGame>["act"];
  onNext: () => void;
  onHideTips: () => void;
  onHandRanks: () => void;
}

/** The felt and the action band of the real table, fed by the game in the page. */
export function PracticeRoom({ view, tracker, handNo, settings, act, onNext, onHideTips, onHandRanks }: PracticeRoomProps) {
  const portrait = useMediaQuery(PHONE_QUERY);
  const flat = useMediaQuery(FLAT_QUERY);
  const [dismissed, setDismissed] = useState(false);
  const state: PublicTableState = view.table;
  const { result, mySeat } = view;
  const hole = useMemo(() => (view.hole ? { ...view.hole, salt: "0x" as const } : null), [view.hole]);
  const own = ownHand(view);
  const amounts = useMemo(() => ({ units: settings.units, bigBlind: state.rules.bigBlind }), [settings.units, state.rules.bigBlind]);
  const log = useCallback((roomy: boolean) => <ActionLog key={roomy ? "column" : "strip"} tracker={tracker} defaultOpen={roomy && !portrait} amounts={amounts} />, [tracker, portrait, amounts]);

  return (
    <>
      <div className={tableStyles.mainHead}>
        <div className={styles.refillSlot}>
          <p className={styles.refill} role="status" data-testid="refill-line">
            {refillText(view)}
          </p>
        </div>
      </div>
      <div className={tableStyles.roomWrap} data-testid="table-view">
        <Stage
          state={state}
          mySeat={mySeat}
          username="You"
          hole={hole}
          commitment={null}
          result={result}
          canSit={false}
          settings={settings}
          layoutName={flat ? "short" : portrait ? "port" : "land"}
          nowMs={0}
          onSit={ignore}
          actions={tracker.tags}
          tracker={tracker}
          logTracker={tracker}
          practice
        />
      </div>
      <ActionArea
        state={state}
        mySeat={mySeat}
        nowMs={0}
        hint=""
        ownHandName={own.title}
        onHandRanks={onHandRanks}
        resultShowing={result !== null}
        result={result}
        afterHand={<AfterHand handNo={handNo} why={result ? whyWon(result, mySeat) : null} onNext={onNext} dismissed={dismissed} onDismiss={() => setDismissed(true)} />}
        units={settings.units}
        explain={settings.explainOptions}
        onHideTips={onHideTips}
        log={log}
        onAct={act}
        practice
      />
      <div className="sr-only" aria-live="polite" data-testid="live-region">
        {announcement(state, mySeat)}
      </div>
      <div className="sr-only" aria-live="polite" data-testid="event-region">
        {[eventAnnouncements(tracker.fresh), result ? resultLines(result, mySeat).join(" ") : ""].filter((x) => x !== "").join(" ")}
      </div>
    </>
  );
}
