"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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
  /** The phone buzzes on my turn. On by default because sound is off by default and vibration bothers nobody else. */
  vibrate: boolean;
  /** Keeps the screen on while I am seated. On by default because a locked phone goes offline and loses its seat. */
  keepAwake: boolean;
  /** Table amounts in TEL or in big blinds (UI-DESIGN 3.5). The cashier and the receipt always show TEL. */
  units: "tel" | "bb";
  /** My cards after a hand that the rules let me muck: ask every time, muck them, or show them when I did not fold. */
  afterHand: "ask" | "muck" | "show";
  /** Out of chips: buy in again from the lobby balance into the held seat without asking. Off until the player turns it on. */
  autoTopUp: boolean;
  /** A line at my turn that says what the buttons do. On until the player hides it. */
  explainOptions: boolean;
}

export const DEFAULT_SETTINGS: TableSettings = { felt: "teal", deck: "4c", cards: "m", view: "seat", motion: "cinematic", sound: false, muted: false, vibrate: true, keepAwake: true, units: "tel", afterHand: "ask", autoTopUp: false, explainOptions: true };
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
      motion: v.motion === "off" || v.motion === "fast" || v.motion === "normal" || v.motion === "cinematic" ? v.motion : DEFAULT_SETTINGS.motion,
      sound: v.sound === true,
      muted: v.muted === true,
      vibrate: v.vibrate !== false,
      keepAwake: v.keepAwake !== false,
      units: v.units === "bb" ? "bb" : "tel",
      afterHand: v.afterHand === "muck" || v.afterHand === "show" ? v.afterHand : "ask",
      autoTopUp: v.autoTopUp === true,
      explainOptions: v.explainOptions !== false,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** The settings storage holds now, or null when the browser blocks storage. */
function readStored(): TableSettings | null {
  try {
    return parseSettings(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function useTableSettings(): { settings: TableSettings; update: (patch: Partial<TableSettings>) => void } {
  const [settings, setSettings] = useState<TableSettings>(DEFAULT_SETTINGS);
  // What this tab holds, and whether storage refused it: then storage is behind the tab and is not read back.
  const latest = useRef<TableSettings>(DEFAULT_SETTINGS);
  const unsaved = useRef(false);
  const show = useCallback((next: TableSettings): void => {
    latest.current = next;
    setSettings(next);
  }, []);
  useEffect(() => {
    const load = (): void => {
      const stored = readStored();
      if (stored === null) return;
      unsaved.current = false;
      show(stored);
    };
    // A change made in another tab of this browser; a null key means storage was cleared.
    const onStorage = (event: StorageEvent): void => {
      if (event.key === STORAGE_KEY || event.key === null) load();
    };
    load();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [show]);
  const update = useCallback(
    (patch: Partial<TableSettings>): void => {
      // On top of what storage holds now, so a tab that missed a change does not write the old value back.
      const next = { ...((unsaved.current ? null : readStored()) ?? latest.current), ...patch };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        unsaved.current = false;
      } catch {
        unsaved.current = true;
      }
      show(next);
    },
    [show],
  );
  return { settings, update };
}
