import type { ReactNode } from "react";
import styles from "./InfoPage.module.css";

export interface InfoSection {
  /** The address of the section: /about#<id>. Other pages may link to it, so keep it when a title changes. */
  id: string;
  title: string;
  body: ReactNode;
}

interface InfoPageProps {
  title: string;
  lead: ReactNode;
  /** The testnet notice. The first sentence carries the weight, the rest explains it. */
  notice: { first: string; rest: string };
  sections: readonly InfoSection[];
}

/** A page people read, /about and /terms: a head, sections with their titles in the margin, and a list of those sections. */
export function InfoPage({ title, lead, notice, sections }: InfoPageProps) {
  return (
    <div className={styles.layout}>
      <article className={styles.article}>
        <header className={styles.head}>
          <h1 className={styles.title}>{title}</h1>
          <p className={styles.lead}>{lead}</p>
          <p className={styles.notice}>
            <strong>{notice.first}</strong> {notice.rest}
          </p>
        </header>
        {sections.map((section) => (
          <section key={section.id} className={styles.section} aria-labelledby={section.id}>
            <h2 id={section.id} className={styles.heading}>
              <a href={`#${section.id}`}>{section.title}</a>
            </h2>
            <div className={styles.body}>{section.body}</div>
          </section>
        ))}
      </article>
      <nav className={styles.contents} aria-labelledby="on-this-page">
        <p id="on-this-page" className={styles.contentsTitle}>
          On this page
        </p>
        <ul>
          {sections.map((section) => (
            <li key={section.id}>
              <a href={`#${section.id}`}>{section.title}</a>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
