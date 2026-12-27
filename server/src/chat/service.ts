// The chat rooms, Global and one for each table: who may write, how often, and who hears about it. The database holds the messages;
// this holds the open connections and the recent posting times, so it needs the server to be one process (as the table service does).
import {
  CHAT_HISTORY,
  checkChatText,
  type ApiErrorCode,
  type ChatEvent,
  type ChatMessageView,
  type ChatModeration,
  type ChatStanding,
  type ChatView,
} from "@telcoinpoker/shared";
import type { ChatRepo, ChatRow } from "../repos/chat";
import type { PlayerRow, PlayersRepo } from "../repos/players";

export const CHAT_RETENTION_DAYS = 30;
export const CHAT_MUTE_HOURS = 24;
/** One player: at most this many messages in any window of this length. */
export const CHAT_BURST = 5;
export const CHAT_BURST_WINDOW_MS = 15_000;
const PURGE_EVERY_MS = 60 * 60_000;
/** Many pages opening at once make one count, not one per page. */
const ONLINE_DELAY_MS = 500;

export class ChatError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ChatError";
  }
}

export interface ChatDeps {
  repo: ChatRepo;
  players: Pick<PlayersRepo, "findByAddress">;
  /** Lower-case addresses that may take messages down. */
  moderators: ReadonlySet<string>;
  /** Lower-case addresses of the house bots, for the label beside a name. */
  houseBots: ReadonlySet<string>;
  warn(obj: object, msg: string): void;
  now?: () => number;
  /** The rooms of the tables; absent while the table service is off. The only thing the chat knows of a table. */
  tables?: {
    has(table: number): boolean;
    mayWriteAt(address: string, table: number): Promise<boolean>;
  };
}

type Author = Pick<ChatRow, "address" | "username" | "country">;
type Listener = (event: ChatEvent) => void;

export class ChatService {
  readonly #listeners = new Set<Listener>();
  /** Address to the times of its messages inside the window. */
  readonly #posted = new Map<string, number[]>();
  readonly #now: () => number;
  /** Author to the end of their last post or mute, while one is under way. */
  readonly #turns = new Map<string, Promise<unknown>>();
  #purgeDueAt = 0;
  #onlineTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: ChatDeps) {
    this.#now = deps.now ?? Date.now;
  }

  /** Refuses a table that has no room. */
  checkRoom(table: number): void {
    if (this.deps.tables?.has(table) !== true) throw new ChatError(400, "BAD_REQUEST", "There is no table with that number.");
  }

  /** Adds an open connection: it hears the Global room, and the room of `table` if one is named. Call the returned function when it closes. */
  listen(listener: Listener, table: number | null = null): () => void {
    const heard: Listener = (event) => {
      if (event.type !== "message" || event.message.table === undefined || event.message.table === table) listener(event);
    };
    this.#listeners.add(heard);
    this.#announceOnline();
    return () => {
      if (this.#listeners.delete(heard)) this.#announceOnline();
    };
  }

  close(): void {
    if (this.#onlineTimer !== null) clearTimeout(this.#onlineTimer);
    this.#onlineTimer = null;
    this.#listeners.clear();
  }

  async view(caller: string | null, table: number | null = null): Promise<Omit<ChatView, "wsUrl">> {
    if (table !== null) this.checkRoom(table);
    this.#purgeWhenDue();
    const [rows, standing] = await Promise.all([this.deps.repo.recent(CHAT_HISTORY, table), this.#standing(caller)]);
    return {
      ...(table === null ? {} : { table }),
      messages: rows.map((r) => this.#toView(r, r)),
      connected: this.#listeners.size,
      you: standing.standing,
      moderator: this.#isModerator(caller),
    };
  }

  async post(caller: string, raw: string, table: number | null = null): Promise<ChatMessageView> {
    return this.#inTurn(caller, () => this.#post(caller, raw, table));
  }

  async #post(caller: string, raw: string, table: number | null): Promise<ChatMessageView> {
    const { standing, player } = await this.#standing(caller);
    if (player === null) throw new ChatError(403, "FORBIDDEN", "Pick a username before you write in the chat.");
    if (standing === "muted") throw new ChatError(403, "FORBIDDEN", "A moderator has paused your chat. Try again later.");
    if (standing !== "ok") throw new ChatError(403, "FORBIDDEN", "This account cannot write in the chat.");
    const checked = checkChatText(raw);
    if (!checked.ok) throw new ChatError(400, "BAD_REQUEST", checked.message);
    if (table !== null) await this.#checkSeat(player.address, table);
    this.#countPost(player.address);
    const { id, createdAt } = await this.deps.repo.add(player.address, checked.text, table);
    const message = this.#toView(player, { id, body: checked.text, createdAt, table });
    this.#publish({ type: "message", message });
    return message;
  }

  /** Takes one message down, or mutes its author and takes everything they wrote down. */
  async moderate(caller: string, id: number, action: ChatModeration): Promise<number[]> {
    if (!this.#isModerator(caller)) throw new ChatError(403, "FORBIDDEN", "Only a moderator can do that.");
    const { repo } = this.deps;
    const author = await repo.authorOf(id);
    if (author === null) throw new ChatError(404, "NOT_FOUND", "That message is gone.");
    if (action === "mute") return this.#inTurn(author, async () => this.#removed(await repo.muteAuthor(author, caller, CHAT_MUTE_HOURS)));
    return this.#removed(await repo.removeOne(id, caller));
  }

  /** A table's room is written by its players only, so that somebody watching cannot feed one of them. House bots never write there. */
  async #checkSeat(address: string, table: number): Promise<void> {
    this.checkRoom(table);
    const seated = !this.deps.houseBots.has(address.toLowerCase()) && (await this.deps.tables?.mayWriteAt(address, table)) === true;
    if (!seated) throw new ChatError(403, "FORBIDDEN", "Take a seat to write to the table.");
  }

  #removed(ids: number[]): number[] {
    if (ids.length > 0) this.#publish({ type: "removed", ids });
    return ids;
  }

  /** One post or mute of an author at a time, so no message slips in between the check for a mute and the mute itself. */
  async #inTurn<T>(author: string, work: () => Promise<T>): Promise<T> {
    const key = author.toLowerCase();
    const run = (this.#turns.get(key) ?? Promise.resolve()).then(work);
    const settled = run.then(() => undefined, () => undefined);
    this.#turns.set(key, settled);
    try {
      return await run;
    } finally {
      if (this.#turns.get(key) === settled) this.#turns.delete(key);
    }
  }

  async #standing(caller: string | null): Promise<{ standing: ChatStanding; player: PlayerRow | null }> {
    if (caller === null) return { standing: "signed-out", player: null };
    const player = await this.deps.players.findByAddress(caller);
    if (player === null) return { standing: "no-profile", player };
    if (player.excludedReason !== null) return { standing: "blocked", player };
    return { standing: (await this.deps.repo.mutedUntil(caller)) === null ? "ok" : "muted", player };
  }

  #isModerator(caller: string | null): boolean {
    return caller !== null && this.deps.moderators.has(caller.toLowerCase());
  }

  #toView(who: Author, message: Pick<ChatRow, "id" | "body" | "createdAt" | "table">): ChatMessageView {
    return {
      // A Global message has no such field, as before there were table rooms.
      ...(message.table === null ? {} : { table: message.table }),
      id: message.id,
      username: who.username,
      country: who.country,
      bot: this.deps.houseBots.has(who.address.toLowerCase()),
      text: message.body,
      sentAt: message.createdAt.toISOString(),
    };
  }

  /** Counts before the insert, so messages sent at the same moment cannot pass together. */
  #countPost(address: string): void {
    const now = this.#now();
    const recent = (at: number): boolean => now - at < CHAT_BURST_WINDOW_MS;
    const mine = (this.#posted.get(address) ?? []).filter(recent);
    if (mine.length >= CHAT_BURST) throw new ChatError(429, "RATE_LIMITED", "You are writing too fast. Wait a few seconds.");
    for (const [who, times] of this.#posted) if (!times.some(recent)) this.#posted.delete(who);
    this.#posted.set(address, [...mine, now]);
  }

  #publish(event: ChatEvent): void {
    for (const listener of this.#listeners) listener(event);
  }

  #announceOnline(): void {
    if (this.#onlineTimer !== null) return;
    this.#onlineTimer = setTimeout(() => {
      this.#onlineTimer = null;
      this.#publish({ type: "connected", count: this.#listeners.size });
    }, ONLINE_DELAY_MS);
    this.#onlineTimer.unref();
  }

  /** In the background: a failed cleanup is tried again an hour later and never fails the request. */
  #purgeWhenDue(): void {
    const now = this.#now();
    if (now < this.#purgeDueAt) return;
    this.#purgeDueAt = now + PURGE_EVERY_MS;
    this.deps.repo.purge(CHAT_RETENTION_DAYS).catch((error: unknown) => {
      this.deps.warn({ err: error }, "old chat messages were not deleted");
    });
  }
}
