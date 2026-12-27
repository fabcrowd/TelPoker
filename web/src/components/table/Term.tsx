"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import styles from "./Term.module.css";
import { anchorOf, TERMS, type TermId } from "./terms";

const GAP = 6;
const EDGE = 8;

export interface DisclosureProps {
  /** Names the button for the stylesheet. */
  name: string;
  /** The button's own words or mark. */
  children: ReactNode;
  /** What the popover says; rendered only while it is open. */
  body: ReactNode;
  /** The accessible name, where the button's words are only a mark. */
  label?: string;
  className?: string;
  /** Where the 44 px press area reaches, when what stands above or below the word must keep its own presses. */
  hit?: "up" | "down";
  /** The popover stands over the button, not under it. */
  above?: boolean;
  /** Hovering or focusing the button opens it too; a press keeps it open until the next one. */
  hover?: boolean;
  /** Draws the popover on the page's body: inside a scaled parent (the felt) a fixed box would be misplaced. */
  portal?: boolean;
}

export interface TermProps {
  id: TermId;
  /** The words as they stand on the page: they stay as they are and become pressable. */
  children: ReactNode;
  hit?: "up" | "down";
}

/** A word with a dotted underline that opens a short explanation, with a link to the page that says more. */
export function Term({ id, children, hit }: TermProps) {
  return (
    <Disclosure
      name={id}
      hit={hit}
      // The blinds are only amounts on the page: the name says what they are.
      label={id === "blinds" && typeof children === "string" ? `Blinds ${children}` : undefined}
      body={
        <>
          {TERMS[id]}{" "}
          {/* A new tab: leaving the table page would take a seated player offline. */}
          {/* A plain anchor: opening a term makes no request (a Next link would prefetch the page). */}
          <a href={`/learn#${anchorOf(id)}`} className={styles.more} target="_blank" rel="noopener">
            More <span className="sr-only">(opens in a new tab)</span>
          </a>
        </>
      }
    >
      {children}
    </Disclosure>
  );
}

/** A button that opens a short popover beside it. The popover is fixed, so no clipping parent cuts it. */
export function Disclosure({ name, children, body, label, className, hit, above = false, hover = false, portal = false }: DisclosureProps) {
  const [open, setOpen] = useState(false);
  /** Opened by a press, not only by the pointer or the focus resting on it. */
  const pressed = useRef(false);
  if (!open) pressed.current = false;
  const [place, setPlace] = useState<CSSProperties>({});
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const popId = useId();

  useLayoutEffect(() => {
    if (!open || !button.current || !pop.current) return;
    const word = button.current.getBoundingClientRect();
    const box = pop.current.getBoundingClientRect();
    const left = Math.max(EDGE, Math.min(word.left, window.innerWidth - box.width - EDGE));
    const under = word.bottom + GAP;
    const top = above || under + box.height > window.innerHeight - EDGE ? Math.max(EDGE, word.top - box.height - GAP) : under;
    setPlace({ left, top });
  }, [open, above]);

  // The place was measured once, so a window or a list that moves under it closes it.
  useEffect(() => {
    if (!open) return;
    const close = (): void => setOpen(false);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  // A popover that the pointer alone opened has no focus inside, so the key handler below never hears Escape.
  useEffect(() => {
    if (!open || !hover) return;
    const escape = (event: KeyboardEvent): void => {
      const target = event.target as Node;
      if (event.key !== "Escape" || button.current?.contains(target) || pop.current?.contains(target)) return;
      event.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [open, hover]);

  // Empty while closed, so the words around it read as before.
  const popover = (
    <span ref={pop} id={popId} className={styles.pop} style={place} hidden={!open} tabIndex={-1}>
      {open ? body : null}
    </span>
  );

  return (
    <span
      className={styles.wrap}
      onMouseEnter={hover ? () => setOpen(true) : undefined}
      onMouseLeave={
        hover
          ? () => {
              if (!pressed.current) setOpen(false);
            }
          : undefined
      }
      onBlur={(event) => {
        // A popover drawn on the body is outside this span in the page, and still part of it.
        if (!event.currentTarget.contains(event.relatedTarget) && !pop.current?.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        // The drawer also closes on Escape: this press is the popover's.
        event.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        className={className ?? styles.term}
        data-term={name}
        data-hit={hit}
        aria-label={label}
        aria-expanded={open}
        aria-controls={popId}
        onFocus={hover ? () => setOpen(true) : undefined}
        onClick={(event) => {
          // Some browsers give a clicked button no focus, and then leaving it could never close the popover.
          event.currentTarget.focus();
          // With `hover` the pointer or the focus has opened it before the press lands: the press keeps it.
          const next = hover ? !pressed.current : !open;
          pressed.current = next;
          setOpen(next);
        }}
      >
        {children}
      </button>
      {portal ? (open ? createPortal(popover, document.body) : null) : popover}
    </span>
  );
}
