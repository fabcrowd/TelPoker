// How a house bot's name is written in plain text. Usernames hold no spaces or brackets, so the mark is unambiguous and a
// visible line can swap it for the tag.
export const BOT_MARK = " (bot)";

export const botName = (name: string, bot: boolean | undefined): string => (bot ? `${name}${BOT_MARK}` : name);
