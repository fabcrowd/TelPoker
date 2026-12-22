"use client";

import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])";

/** Keyboard rules of a modal: focus moves to its first control, Tab stays inside, Escape closes it, and focus goes back to where it was. */
export function useDialogFocus(dialogRef: RefObject<HTMLElement | null>, onClose: () => void): void {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const opener = document.activeElement;
    const controls = (): HTMLElement[] => Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    controls()[0]?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== "Tab") return;
      const all = controls();
      const at = all.findIndex((el) => el === document.activeElement);
      // Only the edges are handled here; between them the browser moves focus itself. -1: focus was lost to the page.
      const edge = event.shiftKey ? at <= 0 : at === -1 || at === all.length - 1;
      if (!edge) return;
      event.preventDefault();
      all[event.shiftKey ? all.length - 1 : 0]?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [dialogRef]);
}
