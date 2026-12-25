"use client";

import { useCallback, useRef, useState } from "react";
import { PHONE_QUERY } from "../../lib/table/layout";
import type { DrawerTab } from "../table/Drawer";
import { HAND_RANKS_BUTTON_ID, MENU_BUTTON_ID } from "./PracticeBar";

const part = (selector: string): HTMLElement | null => document.querySelector<HTMLElement>(selector);

/** The real table's drawer, closed until asked for. Closing it gives the focus back to what opened it. */
export function useDrawer() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<DrawerTab>("help");
  const opener = useRef<HTMLElement | null>(null);

  const openAt = useCallback((next: DrawerTab): void => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("#table-drawer") === null) opener.current = active;
    setOpen(true);
    setTab(next);
    setTimeout(() => {
      part(`[data-testid="drawer-tab-${next}"]`)?.focus();
      // The hand list is in a fold, which a press that leads to it opens.
      const fold = part(`[data-testid="drawer-panel-${next}"] details`) as HTMLDetailsElement | null;
      if (fold) fold.open = true;
    }, 50);
  }, []);

  const close = useCallback((): void => {
    setOpen(false);
    setTimeout(() => {
      const back = opener.current;
      opener.current = null;
      back?.focus();
      // The opener may be gone (the hand's name), or sit in the phone's menu, which has closed since.
      if (back !== null && back !== document.body && document.activeElement === back) return;
      // The bar's own button for this window's size, else the table.
      const fallback = document.getElementById(window.matchMedia?.(PHONE_QUERY).matches ? MENU_BUTTON_ID : HAND_RANKS_BUTTON_ID);
      fallback?.focus();
      if (fallback === null || document.activeElement !== fallback) part('[data-testid="table-main"]')?.focus();
    }, 0);
  }, []);

  return { open, tab, setTab, openAt, close };
}
