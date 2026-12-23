import type { ReactNode } from "react";
import type { StepId, StepState } from "../../lib/onboarding/steps";
import styles from "./GetStarted.module.css";

const WORDS: Record<StepState, string> = { done: "Done", todo: "To do", attention: "Needs attention" };
const PATHS: Record<StepState, string> = {
  done: "M5 12.5l4.5 4.5L19 7.5",
  todo: "M12 5a7 7 0 1 1 0 14a7 7 0 1 1 0-14",
  attention: "M12 4l9 16H3zM12 10v4M12 17.5v.01",
};

export function Step({ id, state, title, children }: { id: StepId; state: StepState; title: string; children: ReactNode }) {
  return (
    <li className={styles.step} data-testid={`step-${id}`} data-state={state}>
      <svg className={styles.icon} viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={PATHS[state]} />
      </svg>
      <div className={styles.body}>
        <h3 className={styles.stepTitle}>
          {title} <span className={styles.state}>{WORDS[state]}</span>
        </h3>
        {children}
      </div>
    </li>
  );
}
