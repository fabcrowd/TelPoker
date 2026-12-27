"use client";

import { useRef, useState } from "react";
import { BrandLockup } from "../../app/BrandMark";
import styles from "./Practice.module.css";

export const MENU_BUTTON_ID = "practice-menu-button";
export const HAND_RANKS_BUTTON_ID = "practice-hand-ranks-button";

function HomeLink({ className }: { className: string | undefined }) {
  return (
    // A full page load: nothing of the practice game is kept, and nothing is fetched ahead of a press.
    <a href="/" className={className} aria-label="TelcoinPoker home">
      <BrandLockup />
    </a>
  );
}

/** The page's own top bar. On a phone everything but the title is behind one menu button. */
export function PracticeBar({ onHandRanks, onSettings }: { onHandRanks: () => void; onSettings: () => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pick = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  return (
    <header
      className={styles.bar}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        setOpen(false);
        button.current?.focus();
      }}
    >
      <HomeLink className={styles.brand} />
      <div className={styles.title}>
        <h1>Practice table</h1>
        <p>Nothing is at stake. You play three computer players.</p>
      </div>
      <button ref={button} id={MENU_BUTTON_ID} type="button" className={`tp-btn quiet ${styles.menuButton}`} aria-expanded={open} aria-controls="practice-menu" onClick={() => setOpen(!open)}>
        Menu
      </button>
      <nav id="practice-menu" aria-label="Practice table" className={`${styles.menu} ${open ? styles.menuOpen : ""}`}>
        <HomeLink className={styles.menuBrand} />
        <a href="/learn" target="_blank" rel="noopener" className="tp-btn quiet" onClick={() => setOpen(false)}>
          How to play <span className="sr-only">(opens in a new tab)</span>
        </a>
        <button id={HAND_RANKS_BUTTON_ID} type="button" className="tp-btn quiet" onClick={pick(onHandRanks)}>
          Hand ranks
        </button>
        <button type="button" className="tp-btn quiet" onClick={pick(onSettings)}>
          Settings
        </button>
        <a href="/#tables" className="tp-btn primary">
          Take a seat
        </a>
      </nav>
    </header>
  );
}
