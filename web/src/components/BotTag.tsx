import { Fragment, type ReactNode } from "react";
import { BOT_MARK } from "../lib/botMark";
import styles from "./BotTag.module.css";

/** The mark beside a house bot's name, the same wherever the name is shown. */
export function BotTag({ testId }: { testId?: string }) {
  return (
    <span className={styles.botTag} data-testid={testId}>
      BOT
    </span>
  );
}

/** A visible line that was written as text, with each plain-text mark shown as the tag. */
export function withBotTags(text: string): ReactNode {
  return text.split(BOT_MARK).map((part, i) => (
    <Fragment key={i}>
      {i > 0 ? <BotTag /> : null}
      {part}
    </Fragment>
  ));
}
