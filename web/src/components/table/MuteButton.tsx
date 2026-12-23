"use client";

import { useCallback, useEffect, useRef } from "react";
import { isTyping } from "../../lib/table/typing";
import type { TableSettings } from "../../lib/table/settings";

const isTextField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || ["TEXTAREA", "SELECT"].includes(target.tagName) || (target instanceof HTMLInputElement && !["range", "checkbox", "radio", "button"].includes(target.type)));

/**
 * The mute state and its M key. Use it once on the page, with the page's own settings.
 * `muted` is what the player hears: it is also true while the sound setting is off, and unmuting then turns sound on.
 */
export function useMuted(settings: TableSettings, update: (patch: Partial<TableSettings>) => void): { muted: boolean; toggleMuted: () => void } {
  const muted = settings.muted || !settings.sound;
  const toggleMuted = useCallback(() => update(muted ? { muted: false, sound: true } : { muted: true }), [muted, update]);
  const latest = useRef(toggleMuted);
  useEffect(() => {
    latest.current = toggleMuted;
  }, [toggleMuted]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.key.toLowerCase() !== "m" || isTextField(event.target) || isTyping(event.target)) return;
      latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return { muted, toggleMuted };
}

export function MuteButton({ muted, onToggle }: { muted: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="tp-iconbtn" onClick={onToggle} aria-pressed={muted} aria-label={muted ? "Unmute sounds" : "Mute sounds"} title={muted ? "Unmute sounds (M)" : "Mute sounds (M)"} data-testid="mute-toggle">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" />
        {muted ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.5a8 8 0 0 1 0 11" />}
      </svg>
    </button>
  );
}
