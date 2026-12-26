// The bot's fixed texts (the answers to questions are in answers.ts, the join check's in challenge.ts).

const NEVER_FIRST = "Admins never message a person first.";

export const START_TEXT = `I help with TelcoinPoker, a poker room on a test network. Its test chips have no value.
${NEVER_FIRST}
Pick a topic. In a private chat you can also type your question.`;

export const TOPICS_TEXT = "Pick a topic. Chips have no value.";

export const NO_MATCH_TEXT = "I have no answer to that. Pick a topic. Chips have no value.";

export const RULES_TEXT = `<b>Group rules</b>
- Be kind. No spam.
- No links to other sites and no forwarded messages.
- Do not discuss a hand that is still being played.
- You must be 18 or older. Do not use the site where online poker with test tokens is unlawful for you.
- This is a testnet. Test TEL and chips have no value. The contracts are not audited.
- ${NEVER_FIRST}`;

export const SCAM_TEXT = `<b>Stay safe</b>
${NEVER_FIRST}
Nobody asks you here in Telegram for a seed phrase, a code, a QR scan or a wallet connection. You connect a wallet only on the site itself.
The only bot of this group is this one.
If someone asks, do not answer them, and tell an admin.`;

export const SITE_TEXT = "The pages of the site:";

export const API_DOWN_TEXT = "The site did not answer. Try again in a minute.";

/** Said in the group, where the bot gives no answers itself. */
export const sentText = (name: string): string => `${name}, I sent you the answer in a private chat.`;
export const PRIVATE_ONLY_TEXT = "I answer in a private chat. Tap the button, then Start.";

export const LINK_NOTICE = "Only text and photos here. Links to other sites and forwarded messages are removed.";
export const FLOOD_NOTICE = "Too many messages at once. You can write again in 10 minutes.";

export const BOT_DESCRIPTION =
  "Help for TelcoinPoker, a poker room on the Adiri test network. Test chips have no value. The contracts are not audited. Admins never message a person first.";
export const BOT_SHORT_DESCRIPTION = "Help for the TelcoinPoker testnet. Test chips have no value.";

const MENTIONS_CHIPS = /chips|test TEL/i;

/** A message that speaks of chips or test TEL also says that they are worth nothing. */
export function withValueNote(text: string, labels: readonly string[] = []): string {
  if (!MENTIONS_CHIPS.test([text, ...labels].join("\n")) || /no value/i.test(text)) return text;
  return `${text}\n\nChips and test TEL have no value.`;
}
