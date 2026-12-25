"use client";

import { useEffect, useState } from "react";
import styles from "./Learn.module.css";

interface ContentsProps {
  /** Each id is the id of a section's h2. */
  sections: readonly { id: string; title: string }[];
}

/** The id of the section being read: the last one in the upper part of the window. Null without IntersectionObserver. */
function useCurrentSection(sections: ContentsProps["sections"]): string | null {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const ids = new Map<Element, string>();
    const inView = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          const id = ids.get(target);
          if (id === undefined) continue;
          if (isIntersecting) inView.add(id);
          else inView.delete(id);
        }
        const last = sections.findLast((section) => inView.has(section.id));
        // Between two sections nothing is in view: the mark stays where it was.
        if (last) setCurrent(last.id);
      },
      { rootMargin: "0px 0px -60% 0px" },
    );
    for (const { id } of sections) {
      const section = document.getElementById(id)?.closest("section");
      if (!section) continue;
      ids.set(section, id);
      observer.observe(section);
    }
    return () => observer.disconnect();
  }, [sections]);
  return current;
}

export function Contents({ sections }: ContentsProps) {
  const current = useCurrentSection(sections);
  return (
    <nav className={styles.contents} aria-label="On this page">
      <p className={styles.contentsTitle}>On this page</p>
      <ul>
        {sections.map((section) => (
          <li key={section.id}>
            <a href={`#${section.id}`} aria-current={section.id === current ? "location" : undefined}>
              {section.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
