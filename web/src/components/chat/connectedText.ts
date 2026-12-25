import type { Chat } from "../../lib/chat/useChat";

/** The same count for the closed bar. */
export const hereText = ({ live, connected }: Pick<Chat, "live" | "connected">): string => (live && connected > 0 ? `${connected} here` : "");

/** Empty while the channel is down: an old count would look live. */
export const connectedText = ({ live, connected }: Pick<Chat, "live" | "connected">): string => (live && connected > 0 ? `${connected} connected` : "");
