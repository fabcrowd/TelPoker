// Pure checks of what the Telegram bot posted about a scheduled game (PLAN §3.18), for the fork's opening run.

/** A post as server/scripts/telegram-fake.ts reports it, with the time the run got it. */
export interface BotPost {
  text: string;
  button?: { text: string; url?: string };
  /** Whether it was sent to the served group's chat. */
  group?: boolean;
  atMs: number;
}

/** How many posts went anywhere but the served group's chat. */
export const astrayPosts = (posts: readonly BotPost[]): number => posts.filter((p) => p.group !== true).length;

export interface ExpectedPost {
  name: string;
  text: RegExp;
  url: string;
  label: string;
  /** The moment the post is due. */
  dueMs: number;
}

/** How long after its moment a post may arrive. */
export const POST_WITHIN_MS = 60_000;
/** A post read a moment before its due time is the run's clock, not an early post. */
const EARLY_MS = 1_000;

const seconds = (ms: number): string => (Math.abs(ms) / 1000).toFixed(1);

/** Exactly one post of its words, within a minute of its moment, with the button to its table. */
export function judgePost(posts: readonly BotPost[], wanted: ExpectedPost): { ok: boolean; detail: string } {
  const found = posts.filter((p) => wanted.text.test(p.text));
  const [post] = found;
  if (post === undefined || found.length !== 1) return { ok: false, detail: `${found.length} posts` };
  const late = post.atMs - wanted.dueMs;
  const when = `${seconds(late)} s ${late < 0 ? "before" : "after"} its moment`;
  if (post.button?.url !== wanted.url || post.button.text !== wanted.label) return { ok: false, detail: `button ${JSON.stringify(post.button ?? null)}, ${when}` };
  return { ok: late >= -EARLY_MS && late <= POST_WITHIN_MS, detail: `1 post, ${when}` };
}

/** "-59:47.7": how long before or after the start. */
export function offsetText(atMs: number, startMs: number): string {
  const off = atMs - startMs;
  const tenths = Math.round(Math.abs(off) / 100);
  return `${off < 0 ? "-" : "+"}${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, "0")}`;
}
