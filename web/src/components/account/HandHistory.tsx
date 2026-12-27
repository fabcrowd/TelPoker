import type { MyHandView } from "@telcoinpoker/shared";
import Link from "next/link";
import type { Hex } from "viem";
import { formatDate, formatNet, netSign } from "../../lib/format";
import { explorerTxUrl } from "../../lib/table/explorer";
import { CardFace } from "../table/CardFace";
import styles from "./HandHistory.module.css";

const RESULT_WORDS = { positive: "Won", negative: "Lost", zero: "Even" } as const;
const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

/** "March 1, 2026, 12:05 UTC": the server renders it, so it cannot know the reader's time zone and names its own. */
function formatEnded(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? formatDate(iso) : `${formatDate(iso)}, ${date.toISOString().slice(11, 16)} UTC`;
}

function Cards({ label, cards }: { label: string; cards: readonly number[] }) {
  return (
    <div className={styles.group}>
      <span className={styles.label}>{label}</span>
      <span className={styles.cards}>
        {cards.map((card) => (
          <CardFace key={card} card={card} />
        ))}
      </span>
    </div>
  );
}

function HandRow({ hand, explorerUrl }: { hand: MyHandView; explorerUrl: string | null }) {
  const sign = netSign(hand.netWei);
  const hash = hand.settleTxHash !== null && TX_HASH.test(hand.settleTxHash) ? (hand.settleTxHash as Hex) : null;
  const link = explorerTxUrl(explorerUrl, hash);
  return (
    <li className={styles.row}>
      <div className={styles.when}>
        <time className={styles.time} dateTime={hand.endedAt}>
          {formatEnded(hand.endedAt)}
        </time>
        <span className={styles.place}>
          {hand.tableNumber === null ? null : `Table ${hand.tableNumber} · `}Hand {hand.handNumber}
        </span>
      </div>
      <div className={styles.dealt}>
        {hand.holeCards === null && hand.board === null ? (
          <span className={styles.note}>Cards not recorded</span>
        ) : (
          <>
            {hand.holeCards ? <Cards label="Your cards" cards={hand.holeCards} /> : null}
            {hand.board === null ? null : hand.board.length === 0 ? (
              <span className={styles.note}>No board dealt</span>
            ) : (
              <Cards label="Board" cards={hand.board} />
            )}
          </>
        )}
      </div>
      <div className={styles.result} data-sign={sign}>
        <span className={styles.label}>{RESULT_WORDS[sign]}</span> <span className={styles.amount}>{formatNet(hand.netWei)}</span>
      </div>
      <div className={styles.chain}>
        {link ? (
          <a className={styles.link} href={link} target="_blank" rel="noopener noreferrer" aria-label={`View on explorer, hand ${hand.handNumber}`}>
            View on explorer
          </a>
        ) : null}
      </div>
    </li>
  );
}

/** The signed-in player's settled hands, newest first as the API gives them. */
export function HandHistory({ hands, nextBefore, explorerUrl }: { hands: readonly MyHandView[]; nextBefore: string | null; explorerUrl: string | null }) {
  if (hands.length === 0) {
    return (
      <div className="card">
        <p>No hands yet.</p>
        <Link href="/#tables" className={styles.link}>
          Go to the lobby
        </Link>
      </div>
    );
  }
  return (
    <>
      <ul className={styles.list} aria-label="Your hands">
        {hands.map((hand) => (
          <HandRow key={hand.handId} hand={hand} explorerUrl={explorerUrl} />
        ))}
      </ul>
      {nextBefore === null ? null : (
        <Link href={`/account/hands?before=${encodeURIComponent(nextBefore)}`} className={`btn btn-secondary ${styles.older}`}>
          Show older hands
        </Link>
      )}
    </>
  );
}
