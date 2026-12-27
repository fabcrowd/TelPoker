// The connections of the game channel: who is connected, who proved a session key, who watches which table.
// A connection is a spectator until it proves a session key. Spectators get public state only; per-seat messages
// go only to the authenticated connections of the owner.
import { randomBytes } from "node:crypto";
import {
  MAX_CLIENT_FRAME_BYTES,
  clientMessageSchema,
  tableAuthMessage,
  type ClientHostActMessage,
  type ClientMessage,
  type ServerMessage,
  type TableErrorCode,
} from "@telcoinpoker/shared";
import { recoverMessageAddress, type Address } from "viem";
import type { Reply } from "./handPlay";
import type { TableHosts } from "./host";
import type { TableLoop } from "./tableLoop";
import type { ChainAdapter, IdentityResolver, TableSink } from "./types";

export interface Connection {
  send(message: ServerMessage): void;
  close(): void;
}

export interface ConnectionHandle {
  receive(raw: string): Promise<void>;
  closed(): void;
}

export interface HubDeps {
  chain: Pick<ChainAdapter, "chainId" | "handLedger" | "activeSessionKey">;
  loops: ReadonlyMap<number, TableLoop>;
  identity: IdentityResolver;
  now?: () => number;
  /** Who holds an admin pass. Absent: nobody is a host. */
  hosts?: TableHosts;
  /** How often the connected hosts are looked at again. */
  hostCheckMs?: number;
}

/** A look is answered from the kept list until that is old, so this adds no chain read per look or per connection. */
const HOST_CHECK_MS = 5_000;

const NOT_HOST = "Only the host, who holds the admin pass, can do that.";

interface ConnState {
  conn: Connection;
  nonce: string;
  owner: Address | null;
  /** The session key the owner was proven with; null whenever `owner` is. */
  key: Address | null;
  watching: Set<number>;
  windowStart: number;
  count: number;
  /** What failed proofs count against: the client key, or this connection alone when none was given. */
  client: string;
  proving: boolean;
  /** The host flag last sent. Absent: this connection's owner has not been told that they are the host. */
  host?: boolean;
}

const RATE_WINDOW_MS = 5_000;
const RATE_MAX_MESSAGES = 40;
/** Each proof costs two chain reads, so the failed ones of a client are bounded too. */
const AUTH_MAX_FAILURES = 10;
const AUTH_FAILURE_WINDOW_MS = 60_000;
const NONCE_BYTES = 16;
/** Far longer than the offline grace of a table: a seat whose note was dropped counts from when it was first seen, so it is long due. */
const CLOSED_MEMORY_MS = 60 * 60_000;

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export class TableHub implements TableSink {
  readonly #conns = new Set<ConnState>();
  /** Owner (lower case) to the time its last connection closed. */
  readonly #closedAt = new Map<string, number>();
  /** Client to the times of its failed proofs within the window, oldest first. */
  readonly #authFailures = new Map<string, number[]>();
  readonly #now: () => number;
  /** Runs only while a connection has been told that it is a host's. */
  #hostTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: HubDeps) {
    this.#now = deps.now ?? Date.now;
  }

  // ------------------------------------------------------------------ TableSink

  publish(table: number, message: ServerMessage): void {
    for (const c of this.#conns) if (c.watching.has(table)) c.conn.send(message);
  }

  sendTo(owner: Address, message: ServerMessage): void {
    for (const c of this.#conns) if (c.owner !== null && same(c.owner, owner)) c.conn.send(message);
  }

  isOnline(owner: Address): boolean {
    for (const c of this.#conns) if (c.owner !== null && same(c.owner, owner)) return true;
    return false;
  }

  isWatching(owner: Address, table: number): boolean {
    for (const c of this.#conns) if (c.owner !== null && same(c.owner, owner) && c.watching.has(table)) return true;
    return false;
  }

  offlineSince(owner: Address): number | null {
    return this.isOnline(owner) ? null : (this.#closedAt.get(owner.toLowerCase()) ?? null);
  }

  /** `key` null: the owner has no active key any more, so no connection speaks for them. */
  keepKey(owner: Address, key: Address | null): void {
    for (const c of this.#conns) {
      if (c.owner === null || c.key === null || !same(c.owner, owner) || (key !== null && same(c.key, key))) continue;
      c.owner = null;
      c.key = null;
      this.#noteClosed(owner); // the connection no longer speaks for the owner
      this.#error(c, "AUTH_FAILED", "Your session key was replaced, so this page was signed out of the table. It connects again and proves the key it holds.");
      // Closed, not only signed out: the page connects again and proves the key it holds, so one stale key read cannot strand a player.
      c.conn.close();
    }
  }

  /** Notes the moment when that was the owner's last connection, and drops the notes too old to matter. */
  #noteClosed(owner: Address | null): void {
    if (owner === null || this.isOnline(owner)) return;
    const now = this.#now();
    for (const [who, at] of this.#closedAt) if (now - at > CLOSED_MEMORY_MS) this.#closedAt.delete(who);
    this.#closedAt.set(owner.toLowerCase(), now);
  }

  #recentFailures(client: string): number[] {
    const now = this.#now();
    return (this.#authFailures.get(client) ?? []).filter((at) => now - at <= AUTH_FAILURE_WINDOW_MS);
  }

  /** Counts a failed proof, and drops the clients whose failures are all too old to matter. */
  #noteAuthFailure(client: string): void {
    const now = this.#now();
    for (const [who, times] of this.#authFailures) if (now - (times.at(-1) ?? 0) > AUTH_FAILURE_WINDOW_MS) this.#authFailures.delete(who);
    this.#authFailures.set(client, [...this.#recentFailures(client), now]);
  }

  // ------------------------------------------------------------------ connections

  connect(conn: Connection, clientKey?: string): ConnectionHandle {
    const nonce = randomBytes(NONCE_BYTES).toString("hex");
    const state: ConnState = {
      conn,
      nonce,
      owner: null,
      key: null,
      watching: new Set(),
      windowStart: this.#now(),
      count: 0,
      client: clientKey ?? nonce,
      proving: false,
    };
    this.#conns.add(state);
    const { chain } = this.deps;
    conn.send({
      type: "hello",
      nonce: state.nonce,
      chainId: chain.chainId,
      handLedger: chain.handLedger,
      authMessage: tableAuthMessage({ chainId: chain.chainId, handLedger: chain.handLedger, nonce: state.nonce }),
    });
    return {
      receive: (raw) => this.#receive(state, raw),
      closed: () => {
        this.#conns.delete(state);
        this.#noteClosed(state.owner);
      },
    };
  }

  #error(state: ConnState, code: TableErrorCode, message: string, table?: number): void {
    state.conn.send({ type: "error", code, message, ...(table === undefined ? {} : { table }) });
  }

  #reply(state: ConnState, reply: Reply, table: number): void {
    if (!reply.ok) this.#error(state, reply.code, reply.message, table);
  }

  #limited(state: ConnState): boolean {
    const now = this.#now();
    if (now - state.windowStart > RATE_WINDOW_MS) {
      state.windowStart = now;
      state.count = 0;
    }
    state.count += 1;
    return state.count > RATE_MAX_MESSAGES;
  }

  /** To this connection only, and not to one that has closed meanwhile: the table gives the reason out once. */
  #tellMissedRemoval(state: ConnState, loop: TableLoop, table: number): void {
    if (state.owner === null || !this.#conns.has(state)) return;
    const message = loop.takeMissedRemoval(state.owner);
    if (message !== null) this.#error(state, "REMOVED", message, table);
  }

  async #receive(state: ConnState, raw: string): Promise<void> {
    if (this.#limited(state)) {
      // One notice per window: an answer to every message would queue without end for a client that does not read.
      if (state.count === RATE_MAX_MESSAGES + 1) this.#error(state, "RATE_LIMITED", "Too many messages.");
      return;
    }
    if (raw.length > MAX_CLIENT_FRAME_BYTES) return this.#error(state, "BAD_MESSAGE", "Message too large.");
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return this.#error(state, "BAD_MESSAGE", "Not JSON.");
    }
    const parsed = clientMessageSchema.safeParse(json);
    if (!parsed.success) return this.#error(state, "BAD_MESSAGE", "Invalid message.");
    await this.#dispatch(state, parsed.data);
  }

  async #dispatch(state: ConnState, msg: ClientMessage): Promise<void> {
    if (msg.type === "ping") return state.conn.send({ type: "pong" });
    if (msg.type === "auth") return this.#auth(state, msg.owner, msg.signature);
    const loop = this.deps.loops.get("table" in msg ? msg.table : 0);
    if (loop === undefined) return this.#error(state, "UNKNOWN_TABLE", "No such table.", msg.table);
    if (msg.type === "watch") {
      state.watching.add(msg.table);
      for (const m of loop.replayFor(state.owner)) state.conn.send(m);
      this.#tellMissedRemoval(state, loop, msg.table);
      return;
    }
    const owner = state.owner;
    if (owner === null) return this.#error(state, "NOT_AUTHENTICATED", "Prove your session key first.", msg.table);
    switch (msg.type) {
      case "seed":
        return this.#reply(state, await loop.submitSeed(owner, msg), msg.table);
      case "action":
        return this.#reply(state, await loop.submitAction(owner, msg), msg.table);
      case "buyIn":
        return this.#reply(state, await loop.requestBuyIn(owner, msg), msg.table);
      case "leave":
        return this.#reply(state, await loop.requestLeave(owner, msg), msg.table);
      case "showCards":
        return this.#reply(state, loop.showCards(owner, msg), msg.table);
      case "startVote":
        return this.#reply(state, loop.startVote(owner, msg), msg.table);
      case "castVote":
        return this.#reply(state, loop.castVote(owner, msg), msg.table);
      case "releaseSeat":
        return this.#reply(state, loop.releaseSeat(owner), msg.table);
      case "claimSeat":
        return this.#reply(state, await loop.requestClaim(owner, msg), msg.table);
      case "hostAct":
        return this.#hostAct(state, loop, owner, msg);
    }
  }

  async #hostAct(state: ConnState, loop: TableLoop, owner: Address, msg: ClientHostActMessage): Promise<void> {
    const { hosts } = this.deps;
    if (hosts !== undefined && !hosts.allow(owner)) return this.#error(state, "RATE_LIMITED", "Too many host actions. Wait a few seconds.", msg.table);
    const host = (await hosts?.isHost(owner)) === true;
    // Signed out, or signed in as another account, while the pass was read.
    if (state.owner !== owner) return this.#error(state, "NOT_AUTHENTICATED", "Prove your session key first.", msg.table);
    if (!host) {
      if (state.host !== undefined) state.host = false;
      state.conn.send({ type: "host", host: false });
      return this.#error(state, "REJECTED", NOT_HOST, msg.table);
    }
    // The proof may be old: the key can have been replaced, revoked or have expired since. An unreadable key refuses too.
    const key = await this.deps.chain.activeSessionKey(owner).catch(() => undefined);
    if (key === undefined) return this.#error(state, "REJECTED", "The table could not check your session key just now. Try again.", msg.table);
    this.keepKey(owner, key); // signs out, with its reason, every connection on a key that is no longer the active one
    if (state.owner !== owner) return;
    this.#reply(state, loop.hostAct(owner, msg), msg.table);
  }

  /** Not waited for: the proof is answered at once, and the page learns a moment later that it is the host's. */
  #tellHost(state: ConnState, owner: Address): void {
    void this.deps.hosts?.isHost(owner).then((host) => {
      if (!host || state.owner !== owner || !this.#conns.has(state)) return;
      state.host = true;
      state.conn.send({ type: "host", host: true });
      this.#watchHosts();
    });
  }

  #watchHosts(): void {
    if (this.#hostTimer !== null) return;
    this.#hostTimer = setTimeout(() => void this.#checkHosts(), this.deps.hostCheckMs ?? HOST_CHECK_MS);
    this.#hostTimer.unref();
  }

  /** Tells those whose standing changed since they were last told: taken off the list, the list unreadable for too long, or back. */
  async #checkHosts(): Promise<void> {
    for (const state of [...this.#conns]) {
      const { owner } = state;
      if (owner === null || state.host === undefined) continue;
      const host = (await this.deps.hosts?.isHost(owner)) === true;
      if (state.owner !== owner || !this.#conns.has(state) || state.host === undefined || state.host === host) continue;
      state.host = host;
      state.conn.send({ type: "host", host });
    }
    this.#hostTimer = null;
    if ([...this.#conns].some((c) => c.host !== undefined)) this.#watchHosts();
  }

  /** One proof at a time per connection, and none for a client that has failed too many lately. */
  async #auth(state: ConnState, owner: Address, signature: `0x${string}`): Promise<void> {
    if (state.proving) return this.#error(state, "AUTH_FAILED", "A proof is already being checked.");
    if (this.#recentFailures(state.client).length >= AUTH_MAX_FAILURES) {
      return this.#error(state, "AUTH_FAILED", "Too many failed proofs from this address. Try again in a minute.");
    }
    state.proving = true;
    try {
      await this.#prove(state, owner, signature);
    } finally {
      state.proving = false;
    }
  }

  async #prove(state: ConnState, owner: Address, signature: `0x${string}`): Promise<void> {
    const { chain, loops, identity } = this.deps;
    const text = tableAuthMessage({ chainId: chain.chainId, handLedger: chain.handLedger, nonce: state.nonce });
    const signer = await recoverMessageAddress({ message: text, signature }).catch(() => null);
    // A failed key read is answered, so the client is not left waiting, and thrown on for the log, with nothing changed.
    const key =
      signer === null
        ? null
        : await chain.activeSessionKey(owner).catch((error: unknown) => {
            this.#error(state, "AUTH_FAILED", "The table could not check your session key just now. Prove it again.");
            throw error;
          });
    if (signer === null || key === null || !same(signer, key)) {
      this.#noteAuthFailure(state.client);
      return this.#error(state, "AUTH_FAILED", "That is not the active session key of that owner.");
    }
    const before = state.owner;
    state.owner = owner;
    state.key = key;
    delete state.host; // told again below if this owner is a host
    this.#noteClosed(before); // the connection now speaks for another owner
    this.keepKey(owner, key); // the key just read is the active one, so a page on another key is stale
    // A failed username read is not fatal: the game does not need the name, and a database outage must not stop a seated player
    // from acting. It is thrown on for the log once the proof is answered.
    const read = identity(owner);
    const username = (await read.catch(() => null))?.username ?? null;
    // Signed out while the name was read: the owner's cards are not replayed to this connection.
    if (state.key !== key) return void (await read);
    state.conn.send({ type: "authed", owner, username, bot: [...loops.values()].some((loop) => loop.isBot(owner)) });
    this.#tellHost(state, owner);
    for (const table of state.watching) {
      const loop = loops.get(table);
      if (loop === undefined) continue;
      for (const m of loop.replayFor(owner)) state.conn.send(m);
      this.#tellMissedRemoval(state, loop, table);
      loop.clientOnline();
    }
    for (const loop of loops.values()) loop.clientOnline();
    await read;
  }
}
