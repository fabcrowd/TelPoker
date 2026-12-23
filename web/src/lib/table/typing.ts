const CHAT = '[data-hotkeys="off"]';

/**
 * Whether a key press or click belongs to something the player is writing, so it must not act on the table. The raise slider is an input too, but
 * takes no text. The whole chat counts: a player who has just pressed Send and types on must not fold with an "f".
 */
export const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.closest(CHAT) !== null || (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) && !(target instanceof HTMLInputElement && target.type === "range")));
