import { BOT_MARK } from "../../lib/botMark";
import { BotTag, withBotTags } from "../BotTag";
import styles from "./Table.module.css";

/** "[Side pot: ]who wins|split amount[ with a hand]" (lib/table/resultLines.ts). */
const PARTS = /^((?:(?:Main|Side) pot(?: \d+)?: )?)(.*?)( (?:wins?|split) )(\S+(?: BB)?)(.*)$/;
/** A longer name is cut; a shorter one has nothing to cut. */
const CUT_OVER = 5;

/** A result's line on the felt, in parts, so that a narrow felt cuts the name and the hand's words and never the amount. */
export function ResultLine({ line }: { line: string }) {
  const match = PARTS.exec(line);
  if (!match) return <>{withBotTags(line)}</>;
  const [, label = "", who = "", verb = "", amount = "", rest = ""] = match;
  const bot = who.endsWith(BOT_MARK);
  const name = bot ? who.slice(0, -BOT_MARK.length) : who;
  return (
    <>
      {label ? <span className={styles.winAmount}>{label}</span> : null}
      <span className={`${styles.winName} ${name.length > CUT_OVER ? styles.winLong : ""}`} data-part="name">
        {withBotTags(name)}
      </span>
      {bot ? <BotTag /> : null}
      <span className={styles.winAmount} data-part="amount">
        {verb}
        {amount}
      </span>
      {rest ? <span className={styles.winTail}>{rest}</span> : null}
    </>
  );
}
