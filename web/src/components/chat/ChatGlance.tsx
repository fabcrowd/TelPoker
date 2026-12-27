import type { ChatMessageView } from "@telcoinpoker/shared";
import { useEffect, useState } from "react";
import { badgeText } from "../../lib/chat/room";
import styles from "./Chat.module.css";

export const ChatIcon = ({ size = 18 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 5h16v11H11l-5 4v-4H4z" />
  </svg>
);

/** The red count of unread messages. A new count pops, as a badge does on a phone. */
export const ChatBadge = ({ count, testId = "chat-unread" }: { count: number; testId?: string }) =>
  count > 0 ? (
    <span key={count} className={styles.badge} data-testid={testId} aria-hidden="true">
      {badgeText(count)}
    </span>
  ) : null;

/** `labelGlobal`: at a table, where the line may be of either room. */
const Line = ({ message, labelGlobal }: { message: ChatMessageView; labelGlobal?: boolean }) => (
  <>
    {labelGlobal && message.table === undefined ? <span className={styles.roomLabel}>Global </span> : null}
    <b>{message.username}</b> {message.text}
  </>
);

const openLabel = (unread: number): string => `Open the player chat${unread > 0 ? `, ${unread} unread` : ""}. `;

export interface GlanceProps {
  messages: readonly ChatMessageView[];
  unread: number;
  onOpen: () => void;
  labelGlobal?: boolean;
}

/** A message older than this is no longer shown on the bar: an old last word reads as a dead room. */
const FRESH_MS = 10 * 60_000;

/** Whether the message is still new. The page draws again when it stops being so. */
function useFresh(sentAt: string | undefined): boolean {
  const until = sentAt === undefined ? 0 : Date.parse(sentAt) + FRESH_MS;
  // Counts the timer's runs: one that fires a moment early is set again.
  const [runs, setRuns] = useState(0);
  useEffect(() => {
    const left = until - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => setRuns((n) => n + 1), left);
    return () => clearTimeout(timer);
  }, [until, runs]);
  return Date.now() < until;
}

/** The newest message on one line while it is new, with the badge. Pressing it opens the chat. `here`: the count in words, where the caller has it. */
export function ChatGlance({ messages, unread, onOpen, labelGlobal, here, testId }: GlanceProps & { here?: string; testId: string }) {
  const newest = messages.at(-1);
  const fresh = useFresh(newest?.sentAt);
  return (
    <button type="button" className={styles.glance} onClick={onOpen} data-hotkeys="off" data-testid={testId}>
      <span className={styles.glanceIcon}>
        <ChatIcon />
        <ChatBadge count={unread} />
      </span>
      <span className="sr-only">{openLabel(unread)}</span>
      <span className={styles.glanceLine} data-testid="chat-newest">
        {newest && fresh ? <Line message={newest} labelGlobal={labelGlobal} /> :["Player chat", here].filter(Boolean).join(" · ")}
      </span>
    </button>
  );
}

/** As many lines as the panel on the felt holds. */
const FELT_LINES = 4;

/** The last messages in the free corner of the wide felt. The pointer on it is enough to count them as read; pressing it opens the chat. */
export function FeltChat({ messages, unread, onOpen, onRead, labelGlobal }: GlanceProps & { onRead: () => void }) {
  const lines = messages.slice(-FELT_LINES);
  return (
    <button type="button" className={`tp-panel ${styles.felt}`} onClick={onOpen} onPointerEnter={onRead} data-hotkeys="off" data-testid="chat-dock">
      <span className="sr-only">{openLabel(unread)}</span>
      <span className={styles.feltHead}>
        Player chat
        <ChatBadge count={unread} />
      </span>
      {lines.length === 0 ? <span className={styles.feltLine}>Say hello to everyone.</span> : null}
      {lines.map((m) => (
        <span key={m.id} className={styles.feltLine}>
          <Line message={m} labelGlobal={labelGlobal} />
        </span>
      ))}
    </button>
  );
}
