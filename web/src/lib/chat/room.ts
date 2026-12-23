import { CHAT_HISTORY, type ChatMessageView } from "@telcoinpoker/shared";

/** Adds messages in order, each once, and keeps the newest ones. */
export function addMessages(current: readonly ChatMessageView[], incoming: readonly ChatMessageView[]): ChatMessageView[] {
  const byId = new Map([...current, ...incoming].map((m) => [m.id, m]));
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-CHAT_HISTORY);
}

/** How many messages of other players came after the last one the player saw. */
export function unreadCount(messages: readonly ChatMessageView[], seenId: number, me: string | null, hidden: ReadonlySet<string>): number {
  return messages.filter((m) => m.id > seenId && m.username !== me && !hidden.has(m.username)).length;
}
