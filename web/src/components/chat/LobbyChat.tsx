"use client";

import type { MyAccount } from "@telcoinpoker/shared";
import { useHiddenPlayers } from "../../lib/chat/hidden";
import { useChat } from "../../lib/chat/useChat";
import styles from "./Chat.module.css";
import { ChatPanel } from "./ChatPanel";
import { connectedText } from "./connectedText";

/** The chat room under the table list. Nothing shows until the server has answered, or when it has no chat. */
export function LobbyChat({ me }: { me: MyAccount | null }) {
  const username = me?.profile?.username ?? null;
  const chat = useChat(username);
  const { hidden, hide, showAll } = useHiddenPlayers();
  if (chat.phase !== "on") return null;
  return (
    <section className={styles.lobby} aria-labelledby="lobby-chat-title" data-testid="lobby-chat">
      <header className={styles.top}>
        <h2 id="lobby-chat-title" className={styles.title}>
          Player chat
        </h2>
        <span className={styles.connected} data-testid="chat-connected">
          {connectedText(chat)}
        </span>
      </header>
      <ChatPanel chat={chat} me={username} hidden={hidden} onHide={hide} onShowAll={showAll} returnTo="/" />
    </section>
  );
}
