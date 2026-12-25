import type { ReactNode } from "react";
import { BOT_MARK } from "../../lib/botMark";
import { BotTag, withBotTags } from "../BotTag";
import styles from "./Table.module.css";

/** "[Side pot: ]who wins|split amount[ with a hand]" (lib/table/resultLines.ts). */
const PARTS = /^((?:(?:Main|Side) pot(?: \d+)?: )?)(.*?)( (?:wins?|split) )(\S+(?: BB)?)(.*)$/;
/** A longer name is cut; a shorter one has nothing to cut. */
const CUT_OVER = 5;
/** What one line of the narrow stage's result box holds beside "Receipt", in characters; the BOT tag counts as TAG_UNITS of them. */
const NARROW_UNITS = 14;
const TAG_UNITS = 5;

function parse(line: string) {
  const match = PARTS.exec(line);
  if (!match) return null;
  const [, label = "", who = "", verb = "", amount = "", rest = ""] = match;
  const bot = who.endsWith(BOT_MARK);
  return { label, name: bot ? who.slice(0, -BOT_MARK.length) : who, bot, verb, amount, rest };
}

/** Whether the narrow stage can say this line beside "Receipt", with the name cut as far as it goes. A line without an amount stays one line. */
export function fitsNarrowLine(line: string): boolean {
  const parts = parse(line);
  if (!parts) return true;
  return Math.min(parts.name.length, CUT_OVER) + (parts.bot ? TAG_UNITS : 0) + (parts.verb.trimStart() + parts.amount).length <= NARROW_UNITS;
}

export interface ResultLineProps {
  line: string;
  /** The phone's stage: no pot label and no words for the hand (the dock below has them). */
  narrow?: boolean;
  /** Two lines: the name over the amount, with these beside them. */
  tall?: { beside: ReactNode; below: ReactNode } | null;
}

/** A result's line on the felt, in parts, so that a narrow felt cuts the name and never the amount. */
export function ResultLine({ line, narrow = false, tall = null }: ResultLineProps) {
  const parts = parse(line);
  if (!parts) return <>{withBotTags(line)}</>;
  const { label, name, bot, verb, amount, rest } = parts;
  const who = (
    <>
      <span className={`${styles.winName} ${name.length > CUT_OVER ? styles.winLong : ""}`} data-part="name">
        {withBotTags(name)}
      </span>
      {bot ? <BotTag /> : null}
    </>
  );
  const won = (
    <span className={styles.winAmount} data-part="amount">
      {tall ? verb.trimStart() : verb}
      {amount}
    </span>
  );
  if (tall) {
    return (
      <>
        <span className={styles.winTop} data-part="top">
          {who}
          {tall.beside}
        </span>
        <span className={styles.winBottom} data-part="bottom">
          {won}
          {tall.below}
        </span>
      </>
    );
  }
  return (
    <>
      {label && !narrow ? <span className={styles.winAmount}>{label}</span> : null}
      {who}
      {won}
      {rest && !narrow ? <span className={styles.winTail}>{rest}</span> : null}
    </>
  );
}
