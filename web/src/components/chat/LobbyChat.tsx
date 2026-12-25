"use client";

import type { MyAccount } from "@telcoinpoker/shared";
import { useEffect, useRef, useState } from "react";
import styles from "./Chat.module.css";
import { ChatGlance } from "./ChatGlance";
import { ChatPanel } from "./ChatPanel";
import { connectedText, hereText } from "./connectedText";
import { useChatRoom } from "./useChatRoom";

/** The chat at the bottom edge of the lobby: the newest message and the badge, always on the screen, and the whole chat over the page when pressed. */
export function LobbyChat({ me }: { me: MyAccount | null }) {
  const username = me?.profile?.username ?? null;
  const [open, setOpen] = useState(false);
  const { chat, shown, unread, hidden, hide, showAll } = useChatRoom(username, open);
  const box = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open === wasOpen.current) return;
    wasOpen.current = open;
    box.current?.querySelector<HTMLElement>(open ? "h2" : "button")?.focus();
  }, [open]);
  // Nothing shows until the server has answered, or when it has no chat.
  if (chat.phase !== "on") return null;
  return (
    <section
      ref={box}
      className={styles.dock}
      data-open={open}
      aria-label="Player chat"
      onKeyDown={(e) => {
        if (open && e.key === "Escape") setOpen(false);
      }}
      data-testid="lobby-chat"
    >
      {open ? (
        <div className={styles.dockPanel}>
          <header className={styles.top}>
            <h2 className={styles.title} tabIndex={-1}>
              Player chat
            </h2>
            <span className={styles.connected} data-testid="chat-connected">
              {connectedText(chat)}
            </span>
            <button type="button" className={styles.close} onClick={() => setOpen(false)} aria-label="Close the chat" data-testid="lobby-chat-close">
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
          </header>
          <ChatPanel chat={chat} me={username} hidden={hidden} onHide={hide} onShowAll={showAll} returnTo="/" />
        </div>
      ) : (
        <ChatGlance messages={shown} unread={unread} here={hereText(chat)} onOpen={() => setOpen(true)} testId="lobby-chat-open" />
      )}
    </section>
  );
}
