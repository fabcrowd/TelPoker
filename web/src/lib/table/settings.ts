"use client";

import { useCallback, useEffect, useState } from "react";

export type Felt = "teal" | "green" | "blue" | "wine" | "slate";

export interface TableSettings {
  felt: Felt;
  /** Four-colour deck (4c) or two-colour (2c). */
  deck: "4c" | "2c";
  cards: "s" | "m" | "l";
  view: "seat" | "classic";
  /** "off" replaces travel and turning with plain state changes (UI-DESIGN 6). */
  motion: "off" | "fast" | "normal" | "cinematic";
  /** Table sounds (synthesized in the page). Off until the player turns them on. */
  sound: boolean;
  /** Silences the table at once (the M key or the speaker button) and leaves the sound setting as it is. */
  muted: boolean;
  /** Table amounts in TEL or in big blinds (UI-DESIGN 3.5). The cashier and the receipt always show TEL. */
  units: "tel" | "bb";
  /** My cards after a hand that the rules let me muck: ask every time, muck them, or show them when I did not fold. */
  afterHand: "ask" | "muck" | "show";
  /** Out of chips: buy in again from the lobby balance into the held seat without asking. Off until the player turns it on. */
  autoTopUp: boolean;
}

export const DEFAULT_SETTINGS: TableSettings = { felt: "teal", deck: "4c", cards: "m", view: "seat", motion: "normal", sound: false, muted: false, units: "tel", afterHand: "ask", autoTopUp: false };
const STORAGE_KEY = "tp-table-settings";

const FELTS: readonly string[] = ["teal", "green", "blue", "wine", "slate"];

/** Reads a stored value and keeps only the fields that are valid, so an old or edited value never breaks the table. */
export function parseSettings(raw: string | null): TableSettings {
  if (raw === null) return DEFAULT_SETTINGS;
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof TableSettings, unknown>>;
    return {
      felt: typeof v.felt === "string" && FELTS.includes(v.felt) ? (v.felt as Felt) : DEFAULT_SETTINGS.felt,
      deck: v.deck === "2c" ? "2c" : "4c",
      cards: v.cards === "s" || v.cards === "l" ? v.cards : "m",
      view: v.view === "classic" ? "classic" : "seat",
      motion: v.motion === "off" || v.motion === "fast" || v.motion === "cinematic" ? v.motion : "normal",
      sound: v.sound === true,
      muted: v.muted === true,
      units: v.units === "bb" ? "bb" : "tel",
      afterHand: v.afterHand === "muck" || v.afterHand === "show" ? v.afterHand : "ask",
      autoTopUp: v.autoTopUp === true,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useTableSettings(): { settings: TableSettings; update: (patch: Partial<TableSettings>) => void } {
  const [settings, setSettings] = useState<TableSettings>(DEFAULT_SETTINGS);
  useEffect(() => setSettings(parseSettings(localStorage.getItem(STORAGE_KEY))), []);
  const update = useCallback((patch: Partial<TableSettings>): void => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  return { settings, update };
}
