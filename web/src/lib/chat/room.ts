import { CHAT_HISTORY, type ChatMessageView } from "@telcoinpoker/shared";

/** Adds messages in order, each once, and keeps the newest ones of each room, so a busy room cannot push the other one out. */
export function addMessages(current: readonly ChatMessageView[], incoming: readonly ChatMessageView[]): ChatMessageView[] {
  const byId = new Map([...current, ...incoming].map((m) => [m.id, m]));
  const kept = new Map<number | undefined, number>();
  const newestFirst = [...byId.values()].sort((a, b) => b.id - a.id).filter((m) => {
    const count = (kept.get(m.table) ?? 0) + 1;
    kept.set(m.table, count);
    return count <= CHAT_HISTORY;
  });
  return newestFirst.reverse();
}

/** How many messages of other players came after the last one the player saw. */
export function unreadCount(messages: readonly ChatMessageView[], seenId: number, me: string | null, hidden: ReadonlySet<string>): number {
  return messages.filter((m) => m.id > seenId && m.username !== me && !hidden.has(m.username)).length;
}

const BADGE_MAX = 99;
export const badgeText = (count: number): string => (count > BADGE_MAX ? `${BADGE_MAX}+` : String(count));

const PREVIEW_WORDS = 3;
/** The characters a bubble has room for on the wide and on the narrow stage. */
export const PREVIEW_CHARS = { land: 22, port: 12 } as const;

/** What a speech bubble shows: the first three words, or as many of them as fit, and "..." for the rest. A long first word is cut. */
export function speechPreview(text: string, room: number = PREVIEW_CHARS.land): string {
  const [first = "", ...rest] = text.split(" ");
  let head = [...first].slice(0, room).join("");
  if (head === first) {
    for (const word of rest.slice(0, PREVIEW_WORDS - 1)) {
      if ([...head, ...word].length + 1 > room) break;
      head = `${head} ${word}`;
    }
  }
  return head === text ? text : `${head.replace(/[.,;:!?-]+$/u, "") || head}...`;
}
