// Which links may stay in the group. Hosts are matched exactly: a subdomain or a look-alike is another host.
export interface LinkRules {
  hosts: ReadonlySet<string>;
  botUsername: string;
  groupUsername: string | null;
  groupId: number;
}

/** Telegram's t.me/c/<id>/<message> form leaves out the -100 of a supergroup's id. */
const internalId = (groupId: number): string => String(groupId).replace(/^-100/, "");

export function isAllowedLink(raw: string, rules: LinkRules): boolean {
  const text = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  if (!URL.canParse(text)) return false;
  const url = new URL(text);
  // Text before an "@" is there to look like another host.
  if (!/^https?:$/.test(url.protocol) || url.username !== "" || url.password !== "") return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host !== "t.me") return rules.hosts.has(host);
  const [first = "", second] = url.pathname.split("/").filter(Boolean);
  if (first === "c") return second === internalId(rules.groupId);
  const name = first.toLowerCase();
  return name === rules.botUsername.toLowerCase() || (rules.groupUsername !== null && name === rules.groupUsername.toLowerCase());
}

export interface Entity {
  type: string;
  offset: number;
  length: number;
  url?: string;
}

/** A mention of another bot sends people to it as a link would. Every bot's username ends in "bot". */
export function mentionsAnotherBot(text: string, entities: readonly Entity[], botUsername: string): boolean {
  const own = `@${botUsername}`.toLowerCase();
  return entities.some((e) => {
    const words = text.slice(e.offset, e.offset + e.length).toLowerCase();
    // A command may name the bot it is for: /start@another_bot.
    const mention = e.type === "mention" ? words : e.type === "bot_command" && words.includes("@") ? words.slice(words.indexOf("@")) : null;
    return mention !== null && mention.endsWith("bot") && mention !== own;
  });
}

/** The links a message carries, shown or hidden behind other words. */
export function linksIn(text: string, entities: readonly Entity[]): string[] {
  return entities.flatMap((e) => (e.type === "url" ? [text.slice(e.offset, e.offset + e.length)] : e.type === "text_link" && e.url ? [e.url] : []));
}
