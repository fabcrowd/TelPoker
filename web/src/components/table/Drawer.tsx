"use client";

import type { KeyboardEvent, ReactNode } from "react";
import styles from "./Table.module.css";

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

function nextIndex(key: string, at: number, count: number): number | null {
  if (key === "ArrowRight") return (at + 1) % count;
  if (key === "ArrowLeft") return (at - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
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
  /** A tab without a panel is not offered: a server without a chat or without votes gives none. */
  panels: Record<Exclude<DrawerTab, "chat" | "votes">, ReactNode> & { chat?: ReactNode; votes?: ReactNode };
}

/** The side drawer: docked beside the room on a wide window, on a narrow one a sheet that unfolds over the room, under the page head and above the action area. Every panel stays mounted, so a typed amount or a deck verdict survives a tab change. */
export function Drawer({ open, tab, onTab, onClose, status = null, notice = null, label = "Cashier, chat, receipt, votes, settings and help", panels, waiting }: DrawerProps) {
  const tabs = TABS.filter((t) => panels[t.id] !== undefined);
  function onTabKey(event: KeyboardEvent<HTMLDivElement>): void {
    const next = tabs[nextIndex(event.key, tabs.findIndex((t) => t.id === tab), tabs.length) ?? -1];
    if (next === undefined) return;
    event.preventDefault();
    onTab(next.id);
    document.getElementById(tabId(next.id))?.focus();
  }
  return (
    <aside
      id="table-drawer"
      className={`${styles.drawer} ${open ? "" : styles.drawerClosed}`}
      aria-label={label}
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
          <div className="tp-tabs" role="tablist" aria-label="Table drawer" onKeyDown={onTabKey}>
            {tabs.map((t) => (
              <button key={t.id} id={tabId(t.id)} type="button" role="tab" className={t.id === tab ? "on" : ""} aria-selected={t.id === tab} aria-controls={panelId(t.id)} tabIndex={t.id === tab ? 0 : -1} data-hotkeys={t.id === "chat" ? "off" : undefined} onClick={() => onTab(t.id)} data-testid={tabId(t.id)}>
                {t.label}
                {t.id === waiting ? (
                  <span className={styles.tabDot} data-testid={`${t.id}-badge`}>
                    <span className="sr-only">, your vote is wanted</span>
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          <button type="button" className={styles.drawerClose} onClick={onClose} aria-label="Close" data-testid="drawer-close">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </div>
      <div className={styles.drawerBody}>
        {tabs.map((t) => (
          <div key={t.id} id={panelId(t.id)} role="tabpanel" aria-labelledby={tabId(t.id)} className={styles.drawerPanel} hidden={t.id !== tab} data-testid={panelId(t.id)}>
            {panels[t.id]}
          </div>
        ))}
      </div>
      {notice ? <div className={styles.drawerNotice}>{notice}</div> : null}
    </aside>
  );
}
