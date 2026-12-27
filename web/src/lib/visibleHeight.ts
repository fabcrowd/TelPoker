"use client";

import { useEffect } from "react";

// Some phone browsers (seen on Chrome for iOS, opened from another app) lay out `100dvh` higher than what can be seen, so the bottom
// of a page of that height, with the table's controls, is out of view. The table takes its height from this variable, and 100dvh
// while it is unset (Table.module.css).

export const VISIBLE_HEIGHT_VAR = "--visible-h";

/** Above this the page is pinch zoomed: the visual viewport is then a part of the page, not the room for it. */
const ZOOMED = 1.01;
/** The keyboard takes this long to leave after its field has lost the focus. */
const KEYBOARD_LEAVES_MS = 300;
/** A phone can report a height that is too large at first load and when the app comes back, and say nothing once it is right. */
const SETTLE_MS = [250, 1000];
const NOT_TEXT =new Set(["button", "checkbox", "color", "file", "radio", "range", "reset", "submit"]);

/** A field that may bring up the on-screen keyboard. */
function writing(): boolean {
  const at = document.activeElement;
  if (at instanceof HTMLInputElement) return !NOT_TEXT.has(at.type);
  return at instanceof HTMLTextAreaElement || (at instanceof HTMLElement && at.isContentEditable);
}

/** The smaller of the two heights a browser reports, so that either one being right is enough. Null under a pinch zoom. */
function visibleHeight(): number | null {
  const visual = window.visualViewport;
  if (!visual) return window.innerHeight;
  return visual.scale > ZOOMED ? null : Math.min(visual.height, window.innerHeight);
}

export function useVisibleHeight(): void {
  useEffect(() => {
    const style = document.documentElement.style;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // While the player writes, the last height stays: the keyboard must not squash the table.
    const measure = (): void => {
      if (writing()) return;
      const height = visibleHeight();
      if (height !== null && height > 0) style.setProperty(VISIBLE_HEIGHT_VAR, `${height}px`);
    };
    let frame = 0;
    let settling: ReturnType<typeof setTimeout>[] = [];
    const stopSettling = (): void => {
      cancelAnimationFrame(frame);
      settling.forEach(clearTimeout);
    };
    // Now, after the first frames, and twice more. A height that did not change moves nothing.
    const settle = (): void => {
      stopSettling();
      measure();
      frame = requestAnimationFrame(() => (frame = requestAnimationFrame(measure)));
      settling = SETTLE_MS.map((ms) => setTimeout(measure, ms));
    };
    // A turned phone has another height, which cannot be read under the keyboard: the stylesheet's own takes over.
    const turned = (): void => (writing() ? void style.removeProperty(VISIBLE_HEIGHT_VAR) : settle());
    const left = (): void => {
      clearTimeout(timer);
      timer = setTimeout(measure, KEYBOARD_LEAVES_MS);
    };
    settle();
    const visual = window.visualViewport;
    visual?.addEventListener("resize", measure);
    visual?.addEventListener("scroll", measure);
    window.addEventListener("resize", measure);
    window.addEventListener("pageshow", settle);
    window.addEventListener("focus", settle);
    document.addEventListener("visibilitychange", settle);
    window.addEventListener("orientationchange", turned);
    document.addEventListener("focusout", left);
    return () => {
      clearTimeout(timer);
      stopSettling();
      visual?.removeEventListener("resize", measure);
      visual?.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      window.removeEventListener("pageshow", settle);
      window.removeEventListener("focus", settle);
      document.removeEventListener("visibilitychange", settle);
      window.removeEventListener("orientationchange", turned);
      document.removeEventListener("focusout", left);
      style.removeProperty(VISIBLE_HEIGHT_VAR);
    };
  }, []);
}
