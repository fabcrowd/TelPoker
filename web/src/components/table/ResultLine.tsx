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

/** The narrow stage's forms: a split is its first name ("You" if it is there) and a count, a pot's label is one word. */
function narrowed({ label, name, bot, verb }: NonNullable<ReturnType<typeof parse>>) {
  const winners = verb === " split " ? (bot ? name + BOT_MARK : name).split(" and ") : [];
  const first = winners.includes("You") ? "You" : (winners[0] ?? "");
  const firstBot = first.endsWith(BOT_MARK);
  return {
    label: label.replace(" pot", ""),
    name: winners.length > 1 ? (firstBot ? first.slice(0, -BOT_MARK.length) : first) : name,
    bot: winners.length > 1 ? firstBot : bot,
    others: Math.max(0, winners.length - 1),
  };
}

/** Whether the narrow stage can say this line beside "Receipt", with the name cut as far as it goes. A line without an amount stays one line. */
export function fitsNarrowLine(line: string): boolean {
  const parts = parse(line);
  if (!parts) return true;
  // A pot's label and a split's count never fit beside "Receipt".
  if (parts.label !== "" || narrowed(parts).others > 0) return false;
  return Math.min(parts.name.length, CUT_OVER) + (parts.bot ? TAG_UNITS : 0) + (parts.verb.trimStart() + parts.amount).length <= NARROW_UNITS;
}

export interface ResultLineProps {
  line: string;
  /** The phone's stage: a short pot label, a split as one name and a count, and no words for the hand (the dock below has them). */
  narrow?: boolean;
  /** No words for the hand: the phone held sideways, whose box never holds them whole. */
  noWords?: boolean;
  /** Two lines: the name over the amount, with these beside them. */
  tall?: { beside: ReactNode; below: ReactNode } | null;
}

/** A result's line on the felt, in parts, so that a narrow felt cuts the name and never the amount. */
export function ResultLine({ line, narrow = false, noWords = false, tall = null }: ResultLineProps) {
  const parts = parse(line);
  if (!parts) return <>{withBotTags(line)}</>;
  const { verb, amount, rest } = parts;
  const { label, name, bot, others } = narrow ? narrowed(parts) : { ...parts, others: 0 };
  const who = (
    <>
      <span className={`${styles.winName} ${name.length > CUT_OVER ? styles.winLong : ""}`} data-part="name">
        {withBotTags(name)}
      </span>
      {bot ? <BotTag /> : null}
      {others > 0 ? <span className={styles.winAmount}> +{others} more</span> : null}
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
          {label ? <span className={styles.winAmount}>{label}</span> : null}
          {who}
          {/* One counter fits in the box: beside a split's, the label alone says there were more pots. */}
          {label && others > 0 ? null : tall.beside}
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
      {rest && !narrow && !noWords ? <span className={styles.winTail}>{rest}</span> : null}
    </>
  );
}
