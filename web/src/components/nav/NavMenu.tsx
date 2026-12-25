"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type FocusEvent, type ReactNode } from "react";
import styles from "./NavMenu.module.css";

export interface NavMenuLink {
  href: string;
  label: string;
  current?: boolean;
  /** Listed only on a narrow window, where the bar has no room for the link itself. */
  narrowOnly?: boolean;
}

interface NavMenuProps {
  label: ReactNode;
  links: readonly NavMenuLink[];
  /** One of the menu's pages is the one shown. */
  current?: boolean;
  /** The page shown is one that only a narrow window lists here, so the button is marked there alone. */
  currentNarrow?: boolean;
  buttonClassName?: string;
  testId?: string;
  /** What comes under the links: a button that is no link. */
  children?: ReactNode;
}

/** The disclosure pattern for site navigation: a button that shows a list of links. It is not an ARIA menu, so Tab moves through it as usual. */
export function NavMenu({ label, links, current = false, currentNarrow = false, buttonClassName = "", testId, children }: NavMenuProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const path = usePathname();

  // Another page, also one reached by the browser's Back, starts with the menu closed.
  useEffect(() => setOpen(false), [path]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: Event): void => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    // On the document: Safari gives a clicked button no focus, so the key may come from outside the menu.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function onBlur(event: FocusEvent): void {
    // Null is a click on something that takes no focus, which the pointer listener judges: Safari focuses no link it is clicked on.
    if (event.relatedTarget !== null && !root.current?.contains(event.relatedTarget)) setOpen(false);
  }

  return (
    <div ref={root} className={styles.menu} onBlur={onBlur}>
      <button
        ref={button}
        type="button"
        className={`${styles.button} ${buttonClassName}`}
        aria-expanded={open}
        aria-controls={listId}
        data-current={current || undefined}
        data-current-narrow={currentNarrow || undefined}
        data-testid={testId}
        onClick={() => setOpen(!open)}
      >
        {label}
        <span className={styles.chevron} aria-hidden="true" />
      </button>
      <ul id={listId} className={styles.list} hidden={!open}>
        {links.map((link) => (
          <li key={link.href} className={link.narrowOnly ? styles.narrowOnly : undefined}>
            <Link href={link.href} className={styles.item} aria-current={link.current ? "page" : undefined} onClick={() => setOpen(false)}>
              {link.label}
            </Link>
          </li>
        ))}
        {children ? <li>{children}</li> : null}
      </ul>
    </div>
  );
}
