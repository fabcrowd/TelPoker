"use client";

import { useCallback, useRef } from "react";
import { useVisibleHeight } from "../../lib/visibleHeight";
import { handName } from "../../lib/table/handName";
import { useTableSettings } from "../../lib/table/settings";
import { Drawer } from "../table/Drawer";
import { HandRanks } from "../table/HandRanks";
import { SettingsPanel } from "../table/SettingsPanel";
import tableStyles from "../table/Table.module.css";
import { TableLoading } from "../table/TableLoading";
import styles from "./Practice.module.css";
import { PracticeBar } from "./PracticeBar";
import { PracticeRoom } from "./PracticeRoom";
import { useDrawer } from "./useDrawer";
import { usePracticeGame } from "./usePracticeGame";

const noWallet = (): void => undefined;

/** A table against three computer players, played entirely in the browser: the real table's parts over the practice driver. */
export function PracticeTable() {
  const { view, handNo, tracker, act, nextHand } = usePracticeGame();
  const { settings, update } = useTableSettings();
  const drawer = useDrawer();
  useVisibleHeight();
  const { openAt } = drawer;
  const openHandRanks = useCallback(() => openAt("help"), [openAt]);
  const openSettings = useCallback(() => openAt("settings"), [openAt]);
  const hideTips = useCallback(() => update({ explainOptions: false }), [update]);
  const tableRef = useRef<HTMLElement>(null);
  const dealNext = useCallback(() => {
    // Next hand goes away with the press: the focus moves to the table, which stays, and never onto an action.
    const active = document.activeElement;
    if (active === null || active === document.body || active.closest('[data-testid="next-hand"]') !== null) tableRef.current?.focus({ preventScroll: true });
    nextHand();
  }, [nextHand]);
  const inHand = view?.table.seats.some((s) => s.seat === view.mySeat && s.inHand) === true && view.result === null;
  const current = inHand && view.hole ? handName([...view.hole.cards, ...(view.table.hand?.board ?? [])]) : null;

  return (
    <div className={`tp ${tableStyles.shell} ${styles.root}`} data-testid="practice-page">
      <PracticeBar onHandRanks={openHandRanks} onSettings={openSettings} />
      <section
        ref={tableRef}
        tabIndex={-1}
        aria-label="Table"
        className={`${tableStyles.main} felt-${settings.felt} ${settings.deck === "2c" ? "deck-2c" : ""} ${settings.motion === "off" ? "mode-off" : ""} motion-${settings.motion}`}
        data-testid="table-main"
      >
        {view && tracker ? (
          <PracticeRoom view={view} tracker={tracker} handNo={handNo} settings={settings} act={act} onNext={dealNext} onHideTips={hideTips} onHandRanks={openHandRanks} />
        ) : (
          <>
            <div className={tableStyles.mainHead}>
              <div className={styles.refillSlot} />
            </div>
            <div className={tableStyles.roomWrap}>
              <TableLoading />
            </div>
            <div className={tableStyles.actionArea} />
          </>
        )}
      </section>
      <Drawer
        label="Settings and help"
        open={drawer.open}
        tab={drawer.tab}
        onTab={drawer.setTab}
        onClose={drawer.close}
        panels={{
          cashier: undefined,
          receipt: undefined,
          settings: <SettingsPanel settings={settings} onChange={update} wallets={[]} activeRdns={null} onChooseWallet={noWallet} practice />,
          help: <HandRanks current={current} />,
        }}
      />
    </div>
  );
}
