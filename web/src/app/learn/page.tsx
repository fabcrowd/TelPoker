import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Contents } from "../../components/learn/Contents";
import { Glossary } from "../../components/learn/Glossary";
import { HandSteps } from "../../components/learn/HandSteps";
import styles from "../../components/learn/Learn.module.css";
import { Moves } from "../../components/learn/Moves";
import prose from "../../components/prose/InfoPage.module.css";
import { HandRanks } from "../../components/table/HandRanks";
import { PAGE_DESCRIPTIONS } from "../../lib/site";
// The table's stylesheet draws the card faces (.tp-card) and the text classes of HandRanks.
import "../table/lamplight.css";

export const metadata: Metadata = {
  title: "How to play",
  description: PAGE_DESCRIPTIONS.learn,
};

const SECTIONS: readonly { id: string; title: string; body: ReactNode }[] = [
  { id: "a-hand", title: "A hand, step by step", body: <HandSteps /> },
  { id: "your-moves", title: "Your moves", body: <Moves /> },
  { id: "which-hand-wins", title: "Which hand wins", body: <HandRanks size="page" /> },
  { id: "words", title: "Words you will meet", body: <Glossary /> },
  {
    id: "try-it",
    title: "Try it",
    body: (
      <div className={styles.closing}>
        <Link className="btn" href="/practice">
          Try a practice hand
        </Link>
        <Link className="btn btn-secondary" href="/#tables">
          See the tables
        </Link>
      </div>
    ),
  },
];

// Only the ids and titles go to the client component.
const CONTENTS = SECTIONS.map(({ id, title }) => ({ id, title }));

export default function LearnPage() {
  return (
    <article className={styles.layout}>
      <header className={styles.head}>
        <h1 className={prose.title}>How to play</h1>
        <p className={prose.lead}>In no-limit hold&apos;em you get two cards, share five more, and win the pot with the best five-card hand or when everyone else folds.</p>
      </header>
      <Contents sections={CONTENTS} />
      {SECTIONS.map((section) => (
        <section key={section.id} className={styles.section} aria-labelledby={section.id}>
          <h2 id={section.id} className={prose.heading}>
            {section.title}
          </h2>
          {section.body}
        </section>
      ))}
    </article>
  );
}
