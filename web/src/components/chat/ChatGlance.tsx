import type { ChatMessageView } from "@telcoinpoker/shared";
import { badgeText } from "../../lib/chat/room";
import styles from "./Chat.module.css";

export const ChatIcon = ({ size = 18 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 5h16v11H11l-5 4v-4H4z" />
  </svg>
);

/** The red count of unread messages. A new count pops, as a badge does on a phone. */
export const ChatBadge = ({ count }: { count: number }) =>
  count > 0 ? (
    <span key={count} className={styles.badge} data-testid="chat-unread" aria-hidden="true">
      {badgeText(count)}
    </span>
  ) : null;

const Line = ({ message }: { message: ChatMessageView }) => (
  <>
    <b>{message.username}</b> {message.text}
  </>
);

const openLabel = (unread: number): string => `Open the player chat${unread > 0 ? `, ${unread} unread` : ""}. `;

export interface GlanceProps {
  messages: readonly ChatMessageView[];
  unread: number;
  onOpen: () => void;
}

/** The newest message on one line, with the badge. Pressing it opens the chat. */
export function ChatGlance({ messages, unread, onOpen, testId }: GlanceProps & { testId: string }) {
  const newest = messages.at(-1);
  return (
    <button type="button" className={styles.glance} onClick={onOpen} data-hotkeys="off" data-testid={testId}>
      <span className={styles.glanceIcon}>
        <ChatIcon />
        <ChatBadge count={unread} />
      </span>
      <span className="sr-only">{openLabel(unread)}</span>
      <span className={styles.glanceLine} data-testid="chat-newest">
        {newest ? <Line message={newest} /> : "Player chat. Say hello."}
      </span>
    </button>
  );
}

/** As many lines as the panel on the felt holds. */
const FELT_LINES = 4;

/** The last messages in the free corner of the wide felt. The pointer on it is enough to count them as read; pressing it opens the chat. */
export function FeltChat({ messages, unread, onOpen, onRead }: GlanceProps & { onRead: () => void }) {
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
          <Line message={m} />
        </span>
      ))}
    </button>
  );
}
