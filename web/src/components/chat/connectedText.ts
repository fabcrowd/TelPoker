import type { Chat } from "../../lib/chat/useChat";

/** Empty while the channel is down: an old count would look live. */
export const connectedText = ({ live, connected }: Pick<Chat, "live" | "connected">): string => (live && connected > 0 ? `${connected} connected` : "");
