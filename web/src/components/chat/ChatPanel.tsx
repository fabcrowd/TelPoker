"use client";

import { CHAT_MAX_LENGTH, checkChatText, type ChatMessageView, type ChatStanding } from "@telcoinpoker/shared";
import Link from "next/link";
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { dayKey, dayLabel, fullTime } from "../../lib/chat/days";
import type { Chat } from "../../lib/chat/useChat";
import { PlayerName } from "../PlayerName";
import styles from "./Chat.module.css";
import { ChatBadge } from "./ChatGlance";
import type { RoomTab, RoomTabs } from "./useChatRoom";

/** The room is left this many characters before the count shows. */
const COUNT_FROM = CHAT_MAX_LENGTH - 40;
/** Closer to the end than this, the list follows new messages. */
const FOLLOW_PX = 60;
const TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

const CLOSED: Record<Exclude<ChatStanding, "ok" | "signed-out" | "no-profile">, string> = {
  muted: "A moderator has paused your chat. You can still read along.",
  blocked: "This account cannot write in the chat.",
};

export interface ChatPanelProps {
  chat: Chat;
  /** The signed-in player's name, or null. */
  me: string | null;
  hidden: ReadonlySet<string>;
  onHide: (username: string) => void;
  onShowAll: () => void;
  /** Where signing in or picking a name leads back to. */
  returnTo: string;
  /** The Table and Global tabs of a table page. */
  rooms?: RoomTabs | null;
}

const ROOMS: readonly { id: RoomTab; label: string }[] = [
  { id: "table", label: "Table" },
  { id: "global", label: "Global" },
];

/** The messages and the line to write one. The heading is the caller's. */
export function ChatPanel({ chat, me, hidden, onHide, onShowAll, returnTo, rooms = null }: ChatPanelProps) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const tab = rooms?.tab ?? "global";
  /** What is being written, for each room apart. */
  const [drafts, setDrafts] = useState<Record<RoomTab, string>>({ table: "", global: "" });
  const setDraft = (next: (now: string) => string): void => setDrafts((all) => ({ ...all, [tab]: next(all[tab]) }));
  // So are a send on its way and its refusal: they are still there when the player comes back to the room.
  const [sending, setSending] = useState<Record<RoomTab, boolean>>({ table: false, global: false });
  const [refusals, setRefusals] = useState<Record<RoomTab, string | null>>({ table: null, global: null });
  /** The table whose room is shown; undefined: Global. */
  const room = rooms !== null && tab === "table" ? rooms.table : undefined;
  const shown = useMemo(() => chat.messages.filter((m) => m.table === room && !hidden.has(m.username)), [chat.messages, room, hidden]);
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const newest = shown.at(-1)?.id ?? 0;
  const spectating = room !== undefined && rooms?.seated === false;

  // The other room is read from its end.
  useLayoutEffect(() => {
    following.current = true;
  }, [room]);
  useLayoutEffect(() => {
    const el = list.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [newest, room]);
  // A list that was hidden has no height to scroll to: it goes to the end when it first gets one.
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (following.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const moderate = (id: number, action: "remove" | "mute"): void => {
    setOpenId(null);
    void chat.moderate(id, action).then(setProblem);
  };

  return (
    <div className={styles.chat} data-hotkeys="off" data-testid="chat-panel" data-live={chat.live}>
      {rooms === null ? null : <Tabs rooms={rooms} />}
      <div
        ref={list}
        className={styles.list}
        role="log"
        aria-label="Chat messages"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.clientHeight > 0) following.current = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_PX;
        }}
        data-testid="chat-list"
      >
        {shown.length === 0 ? <p className={styles.empty}>{chat.phase === "loading" ? "Loading the chat..." : "Nobody has written anything yet. Say hello."}</p> : null}
        {shown.map((m, i) => {
          const before = shown[i - 1];
          const day = before && dayKey(before.sentAt) === dayKey(m.sentAt) ? null : dayLabel(m.sentAt, Date.now());
          return (
            <Fragment key={m.id}>
              {day === null ? null : (
                <div className={styles.day} role="separator" aria-label={day} data-testid="chat-day">
                  {day}
                </div>
              )}
              <Message message={m} mine={m.username === me} open={openId === m.id} onToggle={() => setOpenId(openId === m.id ? null : m.id)}>
                {m.username === me ? null : (
                  <button type="button" className={styles.small} onClick={() => onHide(m.username)}>
                    Hide {m.username}
                  </button>
                )}
                {chat.moderator ? (
                  <>
                    <button type="button" className={styles.small} onClick={() => moderate(m.id, "remove")} data-testid="chat-remove">
                      Remove message
                    </button>
                    <button type="button" className={styles.small} onClick={() => moderate(m.id, "mute")} data-testid="chat-mute">
                      Mute for 24 hours
                    </button>
                  </>
                ) : null}
              </Message>
            </Fragment>
          );
        })}
      </div>
      {hidden.size > 0 ? (
        <p className={styles.note}>
          {hidden.size === 1 ? "1 player is hidden." : `${hidden.size} players are hidden.`}{" "}
          <button type="button" className={styles.textButton} onClick={onShowAll} data-testid="chat-show-all">
            Show everyone
          </button>
        </p>
      ) : null}
      {chat.phase === "on" && !chat.live ? <p className={styles.note}>Connecting to the chat. New messages may be missing.</p> : null}
      {chat.phase !== "on" ? null : chat.you === "ok" && !spectating ? (
        // Keyed by room, so that each has a field of its own.
        <Composer key={tab} text={drafts[tab]} setText={setDraft} sending={sending[tab]} setSending={(now) => setSending((all) => ({ ...all, [tab]: now }))} problem={refusals[tab]} setProblem={(now) => setRefusals((all) => ({ ...all, [tab]: now }))}send={room === undefined ? chat.send : (text) => chat.send(text, room)} label={rooms !== null && tab === "table" ? "Message the table" : rooms !== null ? "Message everyone" : "Message to everyone"} />
      ) : (
        <p className={styles.note} data-testid="chat-closed">
          {chat.you === "ok" ? (
            "Take a seat to write to the table."
          ) : chat.you === "signed-out" ? (
            <Link href={`/login?next=${encodeURIComponent(returnTo)}`} className={styles.join}>
              Sign in to write
            </Link>
          ) : chat.you === "no-profile" ? (
            <Link href={`/welcome?next=${encodeURIComponent(returnTo)}`} className={styles.join}>
              Pick a username to write
            </Link>
          ) : (
            CLOSED[chat.you]
          )}
        </p>
      )}
      <p role="alert" className={styles.problem}>
        {problem}
      </p>
      {/* A low phone shows the one-line form (Chat.module.css). */}
      <p className={styles.rule}>
        <span className={styles.ruleLong}>Everyone can read this. Do not talk about a hand that is still being played, and never share a key or recovery phrase.</span>
        <span className={styles.ruleShort}>Never share a key or talk about a live hand.</span>
      </p>
    </div>
  );
}

/** A segmented control with the keys of the drawer's tabs. */
function Tabs({ rooms }: { rooms: RoomTabs }) {
  const buttons = useRef<Partial<Record<RoomTab, HTMLButtonElement | null>>>({});
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const other: RoomTab = rooms.tab === "table" ? "global" : "table";
    const next: RoomTab | null = event.key === "ArrowLeft" || event.key === "ArrowRight" ? other : event.key === "Home" ? "table" : event.key === "End" ? "global" : null;
    if (next === null) return;
    event.preventDefault();
    rooms.pick(next);
    buttons.current[next]?.focus();
  }
  return (
    <div className={`tp-seg ${styles.rooms}`} role="tablist" aria-label="Chat room" onKeyDown={onKeyDown}>
      {ROOMS.map((t) => (
        <button
          key={t.id}
          ref={(el) => {
            buttons.current[t.id] = el;
          }}
          type="button"
          role="tab"
          className={t.id === rooms.tab ? "on" : ""}
          aria-selected={t.id === rooms.tab}
          aria-label={rooms.unread[t.id] > 0 ? `${t.label}, ${rooms.unread[t.id]} unread` : undefined}
          tabIndex={t.id === rooms.tab ? 0 : -1}
          onClick={() => rooms.pick(t.id)}
          data-testid={`chat-room-${t.id}`}
        >
          <span className={styles.roomName}>
            {t.label}
            <ChatBadge count={rooms.unread[t.id]} testId="chat-room-unread" />
          </span>
        </button>
      ))}
    </div>
  );
}

function Message({ message, mine, open, onToggle, children }: { message: ChatMessageView; mine: boolean; open: boolean; onToggle: () => void; children: ReactNode }) {
  const hasActions = Array.isArray(children) ? children.some(Boolean) : Boolean(children);
  return (
    <div className={styles.message} data-mine={mine} data-testid="chat-message">
      <div className={styles.head}>
        <PlayerName username={message.username} country={message.country} bot={message.bot} />
        <time dateTime={message.sentAt} title={fullTime(message.sentAt)}>
          {TIME.format(new Date(message.sentAt))}
        </time>
        {hasActions ? (
          <button type="button" className={styles.more} onClick={onToggle} aria-expanded={open} aria-label={`Options for the message of ${message.username}`} data-testid="chat-more">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="currentColor">
              <circle cx="5" cy="12" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="19" cy="12" r="2" />
            </svg>
          </button>
        ) : null}
      </div>
      <p className={styles.text}>{message.text}</p>
      {open && hasActions ? <div className={styles.actions}>{children}</div> : null}
    </div>
  );
}

interface ComposerProps {
  text: string;
  setText: (next: (now: string) => string) => void;
  send: (text: string) => Promise<string | null>;
  label: string;
  sending: boolean;
  setSending: (now: boolean) => void;
  problem: string | null;
  setProblem: (now: string | null) => void;
}

function Composer({ text, setText, send, label, sending, setSending, problem, setProblem }: ComposerProps) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const length = [...text].length;

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    // Pressing Send takes the focus: the next word belongs in the field again.
    field.current?.focus();
    if (sending) return;
    const checked = checkChatText(text);
    if (!checked.ok) return setProblem(checked.message);
    setSending(true);
    const refusal = await send(checked.text);
    setSending(false);
    setProblem(refusal);
    // What was typed while the message was on its way stays.
    if (refusal === null) setText((now) => (now === text ? "" : now));
  }

  return (
    <form className={styles.composer} onSubmit={(e) => void onSubmit(e)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <div className={styles.line}>
        <input
          ref={field}
          id={id}
          type="text"
          className={styles.input}
          value={text}
          onChange={(e) => {
            const typed = e.target.value;
            setText(() => typed);
            setProblem(null);
          }}
          placeholder={label}
          autoComplete="off"
          enterKeyHint="send"
          data-testid="chat-input"
        />
        <button type="submit" className={styles.send} aria-disabled={sending} data-testid="chat-send">
          Send
        </button>
      </div>
      {length >= COUNT_FROM ? (
        <p className={styles.count} data-over={length > CHAT_MAX_LENGTH}>
          {length} of {CHAT_MAX_LENGTH}
        </p>
      ) : null}
      <p role="alert" className={styles.problem} data-testid="chat-problem">
        {problem}
      </p>
    </form>
  );
}
