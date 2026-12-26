// The join check's question. Everything a tap needs is in the button itself, under a MAC keyed from the bot token, so a tap
// can be checked after a restart and no database is needed. A button does not say which symbol it shows: its choice is only
// inside the MAC. No text here may hold a link or ask for anything but a tap: copies of "verification" bots that do are how
// accounts are stolen.
import { createHmac, timingSafeEqual } from "node:crypto";

export const SYMBOLS = [
  { name: "spade", label: "♠" },
  { name: "heart", label: "♥" },
  { name: "diamond", label: "♦" },
  { name: "club", label: "♣" },
  { name: "star", label: "★" },
  { name: "circle", label: "●" },
] as const;

export type Symbol6 = (typeof SYMBOLS)[number];
export const TIME_LIMIT_SECONDS = 240;
const MAC_BYTES = 12;

export interface Tap {
  chatId: number;
  /** Unix seconds. */
  expiry: number;
  right: boolean;
}

export interface Challenge {
  question(chatId: number, userId: number, expiry: number): { target: Symbol6; buttons: { label: string; data: string }[] };
  /** Null when the button was not made for this user by this bot, or was changed. Expiry is for the caller to check. */
  read(data: string, userId: number): Tap | null;
}

export function createChallenge(token: string): Challenge {
  const key = createHmac("sha256", token).update("telegram join check v1").digest();
  const mac = (...parts: (string | number)[]): Buffer => createHmac("sha256", key).update(parts.join("|")).digest();
  const sign = (chatId: number, userId: number, expiry: number, choice: number): string =>
    mac("button", chatId, userId, expiry, choice).subarray(0, MAC_BYTES).toString("base64url");
  const target = (chatId: number, userId: number, expiry: number): number => mac("target", chatId, userId, expiry).readUInt32BE(0) % SYMBOLS.length;

  return {
    question(chatId, userId, expiry) {
      const order = SYMBOLS.map((symbol, choice) => ({ symbol, choice, rank: mac("order", chatId, userId, expiry, choice).toString("hex") })).sort((a, b) => a.rank.localeCompare(b.rank));
      const head = `j.${chatId.toString(36)}.${expiry.toString(36)}`;
      return {
        target: SYMBOLS[target(chatId, userId, expiry)] as Symbol6,
        buttons: order.map(({ symbol, choice }) => ({ label: symbol.label, data: `${head}.${sign(chatId, userId, expiry, choice)}` })),
      };
    },
    read(data, userId) {
      const match = /^j\.(-?[0-9a-z]{1,12})\.([0-9a-z]{1,8})\.([A-Za-z0-9_-]{16})$/.exec(data);
      if (match === null) return null;
      const chatId = parseInt(match[1] as string, 36);
      const expiry = parseInt(match[2] as string, 36);
      const given = Buffer.from(match[3] as string);
      const choice = SYMBOLS.findIndex((_, i) => timingSafeEqual(Buffer.from(sign(chatId, userId, expiry, i)), given));
      return choice < 0 ? null : { chatId, expiry, right: choice === target(chatId, userId, expiry) };
    },
  };
}

export const JOIN_TEXT = {
  request: (target: string): string => `Tap the ${target} to join the TelcoinPoker group. You have 4 minutes.`,
  welcome: "Correct. Welcome to the group.",
  /** The question's message after an approval, with the one link the join check sends: this bot's own start link. */
  start: "You are in. Welcome to TelcoinPoker!\nPress the button, then Start: I will show you how to get to a table and answer your questions here.",
  startButton: "Start the help bot",
  wrong: "That was not the right one.",
  late: "The time is over.",
  gone: "This question is no longer open.",
  notYours: "This question is not for you, or it no longer works.",
} as const;

/** A person's name as the bot repeats it: letters, digits and spaces only, so that it can never read as a link. */
export function safeName(name: string): string {
  const words = name.normalize("NFKC").replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  // Cut by code points: a cut by UTF-16 units can leave half a character.
  const clean = Array.from(words).slice(0, 32).join("").trim();
  return clean === "" || /seed|phrase|phone|wallet|code|qr/i.test(clean) ? "New member" : clean;
}
