import type { ReactNode } from "react";
import type { StepId, StepState } from "../../lib/onboarding/steps";
import styles from "./GetStarted.module.css";

const WORDS: Record<StepState, string> = { done: "Done", todo: "To do", attention: "Needs attention" };
const PATHS: Record<StepState, string> = {
  done: "M5 12.5l4.5 4.5L19 7.5",
  todo: "M12 5a7 7 0 1 1 0 14a7 7 0 1 1 0-14",
  attention: "M12 4l9 16H3zM12 10v4M12 17.5v.01",
};

interface StepProps {
  id: StepId;
  state: StepState;
  title: string;
  /** The first step that is not done: it alone shows in full. */
  open: boolean;
  /** Shown whether or not the step is open: what can be used now and what came of using it. A closed step hides explanation only. */
  always?: ReactNode;
  /** Shown like `always`, above the explanation: a balance and its warning. */
  before?: ReactNode;
  children: ReactNode;
}

export function Step({ id, state, title, open, always, before, children }: StepProps) {
  return (
    <li className={styles.step} data-testid={`step-${id}`} data-state={state} data-open={open}>
      {/* A later step is its name alone. */}
      {open || state !== "todo" ? (
        <svg className={styles.icon} viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d={PATHS[state]} />
        </svg>
      ) : null}
      <div className={styles.body}>
        <h3 className={styles.stepTitle}>
          {title} <span className={styles.state}>{WORDS[state]}</span>
        </h3>
        {/* Hidden, not removed: what a step says stays readable in the page, and a claim under way keeps its place. */}
        {before}
        <div hidden={!open}>{children}</div>
        {always}
      </div>
    </li>
  );
}
