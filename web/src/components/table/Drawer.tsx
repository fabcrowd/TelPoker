"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { VISIBLE_HEIGHT_VAR } from "../../lib/visibleHeight";
import { cardName, CardText, suitOf } from "./CardFace";
import styles from "./Table.module.css";
import { Ticker } from "./Ticker";

export type DrawerTab = "cashier" | "chat" | "receipt" | "votes" | "settings" | "help";

const TABS: readonly { id: DrawerTab; label: string }[] = [
  { id: "cashier", label: "Cashier" },
  { id: "chat", label: "Chat" },
  { id: "receipt", label: "Receipt" },
  { id: "votes", label: "Votes" },
  { id: "settings", label: "Settings" },
  { id: "help", label: "Help" },
];

const tabId = (id: DrawerTab): string => `drawer-tab-${id}`;
const panelId = (id: DrawerTab): string => `drawer-panel-${id}`;

/** The share of the screen's height at which an upright phone's sheet ends, and the least height it keeps. */
const SHEET_END = 0.55;
const SHEET_MIN_PX = 200;
/** The least height of a sheet that has given way to the viewer's cards, and the gap it leaves over them. */
const SHEET_CARDS_MIN_PX = 140;
const CARDS_GAP_PX = 2;
/** A visible area this much shorter than the window means that the on-screen keyboard is up. */
const KEYBOARD_PX = 150;
/** How long the controls ignore taps after they come in under the sheet, so that a button never takes a tap meant for what stood there. */
export const TAP_GUARD_MS = 300;
const TURN_BAR_PX = 44;
const TEXT_FIELD = 'textarea, input:not([type="button"], [type="checkbox"], [type="radio"], [type="range"], [readonly])';

/** An upright phone's drawer is a sheet over the top of the table, not a dialog: the table under it stays live. */
export interface DrawerSheet {
  /** The deadline of the viewer's turn; null while it is not theirs. */
  turnDeadlineMs: number | null;
  /** The newest action of the hand, or whose turn it is; empty says nothing. */
  line: ReactNode;
  /** The pot and the board for the strip at the sheet's lower edge; null between hands, when the strip is gone. */
  hand: { pot: string; board: readonly number[]; twoColor: boolean } | null;
}

function nextIndex(key: string, at: number, count: number): number | null {
  if (key === "ArrowRight") return (at + 1) % count;
  if (key === "ArrowLeft") return (at - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** Where the viewer's own cards begin on the screen; null while there are none. */
function ownCardsTop(): number | null {
  const tops = [...document.querySelectorAll('[data-testid="own-hole"] [data-card]')].map((card) => card.getBoundingClientRect()).flatMap((r) => (r.height > 0 ? [r.top] : []));
  return tops.length === 0 ? null : Math.min(...tops);
}

/** The sheet's height, and where the text field stands while the keyboard is up (null otherwise). Neither is set for the docked drawer. */
function useSheetRoom(ref: RefObject<HTMLElement | null>, on: boolean): { height: number | null; fieldTop: number | null } {
  const [height, setHeight] = useState<number | null>(null);
  const [fieldTop, setFieldTop] = useState<number | null>(null);
  useEffect(() => {
    const sheet = ref.current;
    if (!on || !sheet) {
      setHeight(null);
      setFieldTop(null);
      return;
    }
    const view = window.visualViewport;
    /** `reveal` brings the field into what is left of the sheet: not on a scroll, which is the player's. */
    const measure = (reveal: boolean): void => {
      const top = sheet.getBoundingClientRect().top;
      const field = document.activeElement;
      const keyboard = view != null && field instanceof HTMLElement && sheet.contains(field) && field.matches(TEXT_FIELD) && window.innerHeight - view.height > KEYBOARD_PX;
      // The height that can be seen: some phone browsers lay out more (lib/visibleHeight.ts).
      const seen = parseFloat(document.documentElement.style.getPropertyValue(VISIBLE_HEIGHT_VAR)) || window.innerHeight;
      const share = Math.max(SHEET_MIN_PX, seen * SHEET_END - top);
      // The viewer's own cards stay in sight under the sheet: it gives way to them, down to a least height.
      const cards = ownCardsTop();
      const full = cards === null ? share : Math.min(share, Math.max(SHEET_CARDS_MIN_PX, cards - CARDS_GAP_PX - top));
      const next = keyboard ? Math.min(full, view.offsetTop + view.height - top) : full;
      setHeight(next);
      if (keyboard && reveal) {
        // At once, so that the field is scrolled to inside the new height and not the old one.
        sheet.style.height = `${next}px`;
        field.scrollIntoView?.({ block: "nearest" });
      }
      setFieldTop(keyboard ? field.getBoundingClientRect().top : null);
    };
    const room = (): void => measure(true);
    const scrolled = (): void => measure(false);
    // The next field has not got the focus yet while this one loses it.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = (): void => {
      clearTimeout(timer);
      timer = setTimeout(room, 0);
    };
    room();
    // The cards are dealt, move and are scaled with the table under the sheet: each such change is measured again.
    const table = document.querySelector('[data-testid="table-view"]');
    const watch = table !== null && typeof MutationObserver !== "undefined" ? new MutationObserver(scrolled) : null;
    if (table !== null) watch?.observe(table, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "class"] });
    // The visible height settles a moment after a load or a return to the app, with no resize to say so.
    watch?.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    table?.addEventListener("animationend", scrolled);
    table?.addEventListener("transitionend", scrolled);
    window.addEventListener("resize", room);
    view?.addEventListener("resize", room);
    view?.addEventListener("scroll", scrolled);
    sheet.addEventListener("focusin", room);
    sheet.addEventListener("focusout", soon);
    sheet.addEventListener("scroll", scrolled, true);
    return () => {
      clearTimeout(timer);
      watch?.disconnect();
      table?.removeEventListener("animationend", scrolled);
      table?.removeEventListener("transitionend", scrolled);
      window.removeEventListener("resize", room);
      view?.removeEventListener("resize", room);
      view?.removeEventListener("scroll", scrolled);
      sheet.removeEventListener("focusin", room);
      sheet.removeEventListener("focusout", soon);
      sheet.removeEventListener("scroll", scrolled, true);
    };
  }, [ref, on]);
  return { height, fieldTop };
}

/** While the sheet is open: a turn that begins gets its controls a moment before they take taps, and Escape closes the sheet from anywhere. */
function useSheetGuards(ref: RefObject<HTMLElement | null>, on: boolean, myTurn: boolean, onClose: () => void): void {
  const arrived = useRef(Number.NEGATIVE_INFINITY);
  const openNow = useRef(on);
  useLayoutEffect(() => {
    openNow.current = on;
  }, [on]);
  useLayoutEffect(() => {
    if (myTurn && openNow.current) arrived.current = Date.now();
  }, [myTurn]);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (!on) return;
    const tap = (event: Event): void => {
      if (Date.now() - arrived.current >= TAP_GUARD_MS || !(event.target instanceof Element) || !event.target.closest('[data-testid="action-band"]')) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const key = (event: globalThis.KeyboardEvent): void => {
      // Inside the sheet its own handler closes it; an open panel over the page takes Escape for itself.
      if (event.key !== "Escape" || event.defaultPrevented || ref.current?.contains(event.target as Node) || document.querySelector('[role="dialog"][data-testid$="-panel"]')) return;
      close.current();
    };
    document.addEventListener("click", tap, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("click", tap, true);
      document.removeEventListener("keydown", key);
    };
  }, [ref, on]);
}

export interface DrawerProps {
  open: boolean;
  tab: DrawerTab;
  onTab: (tab: DrawerTab) => void;
  onClose: () => void;
  /** Shown above the tabs: what a narrow top bar has no room for. */
  status?: ReactNode;
  /** A notice of the room, under the panels, while the drawer covers the room. */
  notice?: ReactNode;
  /** The drawer's accessible name, where it holds other tabs. */
  label?: string;
  /** A tab where something waits for the player: it carries a mark. */
  waiting?: DrawerTab;
  /** Set on an upright phone. */
  sheet?: DrawerSheet | null;
  /** Beside Close: the button that trades the menu for the chat and back, where the sheet covers the table's own two. */
  swap?: ReactNode;
  /** A tab without a panel is not offered: a server without a chat or without votes gives none. */
  panels: Record<Exclude<DrawerTab, "chat" | "votes">, ReactNode> & { chat?: ReactNode; votes?: ReactNode };
}

/** The side drawer: docked beside the room on a wide window, on a narrow one a sheet that unfolds over the room, under the page head and above the action area. It shows either the menu with its tabs or the chat alone. Every panel stays mounted, so a typed amount, a draft or a deck verdict survives a change. */
export function Drawer({ open, tab, onTab, onClose, status = null, notice = null, label = "Cashier, receipt, votes, settings and help", sheet = null, swap = null, panels, waiting }: DrawerProps) {
  const offered = TABS.filter((t) => panels[t.id] !== undefined);
  const chat = tab === "chat";
  // The chat is not one of the menu's tabs: it has its own button.
  const tabs = offered.filter((t) => t.id !== "chat");
  const ref = useRef<HTMLElement>(null);
  const on = open && sheet !== null;
  const deadline = sheet?.turnDeadlineMs ?? null;
  const { height, fieldTop } = useSheetRoom(ref, on);
  useSheetGuards(ref, on, deadline !== null, onClose);
  function onTabKey(event: KeyboardEvent<HTMLDivElement>): void {
    const next = tabs[nextIndex(event.key, tabs.findIndex((t) => t.id === tab), tabs.length) ?? -1];
    if (next === undefined) return;
    event.preventDefault();
    onTab(next.id);
    document.getElementById(tabId(next.id))?.focus();
  }
  return (
    <aside
      ref={ref}
      id="table-drawer"
      className={`${styles.drawer} ${open ? "" : styles.drawerClosed}`}
      style={height === null ? undefined : { height }}
      aria-label={chat ? "Chat" : label}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      data-testid="table-drawer"
      data-open={open}
    >
      <div className={styles.drawerHead}>
        {status ? <div className={styles.drawerStatus}>{status}</div> : null}
        <div className={styles.drawerTabs}>
          {chat ? (
            <h2 className={styles.drawerTitle}>Chat</h2>
          ) : (
            <div className="tp-tabs" role="tablist" aria-label="Table drawer" onKeyDown={onTabKey}>
              {tabs.map((t) => (
                <button key={t.id} id={tabId(t.id)} type="button" role="tab" className={t.id === tab ? "on" : ""} aria-selected={t.id === tab} aria-controls={panelId(t.id)} tabIndex={t.id === tab ? 0 : -1} onClick={() => onTab(t.id)} data-testid={tabId(t.id)}>
                  {t.label}
                  {t.id === waiting ? (
                    <span className={styles.tabDot} data-testid={`${t.id}-badge`}>
                      <span className="sr-only">, your vote is wanted</span>
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          )}
          {swap}
          <button type="button" className={styles.drawerClose} onClick={onClose} aria-label="Close" data-testid="drawer-close">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </div>
      <div className={`${styles.drawerBody} ${chat ? styles.drawerBodyChat : ""}`}>
        {offered.map((t) => (
          <div key={t.id} id={panelId(t.id)} role={t.id === "chat" ? "region" : "tabpanel"} aria-label={t.id === "chat" ? "Chat" : undefined} aria-labelledby={t.id === "chat" ? undefined : tabId(t.id)} className={styles.drawerPanel} hidden={t.id !== tab} data-testid={panelId(t.id)}>
            {panels[t.id]}
          </div>
        ))}
      </div>
      {notice ? <div className={styles.drawerNotice}>{notice}</div> : null}
      {sheet ? (
        <div className={`${styles.drawerStrip} ${sheet.hand?.twoColor ? "deck-2c" : ""}`} data-on={sheet.hand !== null} data-testid="drawer-strip">
          {sheet.hand ? (
            <>
              <span className={styles.stripPot}>
                Pot <strong>{sheet.hand.pot}</strong>
              </span>
              <span className={styles.stripBoard}>
                {sheet.hand.board.map((card) => (
                  <span key={card} className={styles.stripCard} data-suit={suitOf(card)} role="img" aria-label={cardName(card)}>
                    <CardText card={card} />
                  </span>
                ))}
              </span>
            </>
          ) : null}
          {/* Always there, so that a screen reader hears it change. */}
          <p className={styles.stripLine} aria-live="polite" data-testid="drawer-action">
            {sheet.hand ? sheet.line : null}
          </p>
        </div>
      ) : null}
      {on && deadline !== null && fieldTop !== null ? (
        // Pressing it must not move the focus before the click: the click itself closes the keyboard.
        <button type="button" className={styles.turnOverField} style={{ top: fieldTop - TURN_BAR_PX }} onPointerDown={(e) => e.preventDefault()} onClick={() => (document.activeElement as HTMLElement | null)?.blur()} data-testid="turn-over-field">
          <Ticker everyMs={250}>{(nowMs) => `Your turn · ${Math.ceil(Math.max(0, deadline - nowMs) / 1000)} s`}</Ticker>
        </button>
      ) : null}
    </aside>
  );
}
