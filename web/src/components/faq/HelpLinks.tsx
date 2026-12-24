"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { QUESTION_IDS } from "./Faq";
import styles from "./HelpLinks.module.css";

/** The hashes the home page answered to while it held the questions and the setup check, and the two sections' names. */
const SECTIONS: Readonly<Record<string, string>> = {
  faq: "questions",
  "faq-title": "questions",
  questions: "questions",
  setup: "setup",
  "setup-check-title": "setup",
};

/** The home page's way to /help, which also sends an old address of a question or of the setup check there. */
export function HelpLinks() {
  const router = useRouter();
  useEffect(() => {
    const follow = (): void => {
      const hash = window.location.hash.slice(1);
      const target = Object.hasOwn(SECTIONS, hash) ? SECTIONS[hash] : QUESTION_IDS.includes(hash) ? hash : null;
      if (target) router.replace(`/help#${target}`);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [router]);
  return (
    <nav className={styles.row} aria-label="Questions and setup">
      <Link href="/help#questions">Common questions</Link>
      <Link href="/help#setup">Check my setup</Link>
    </nav>
  );
}
