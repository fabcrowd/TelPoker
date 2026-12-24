import {
  actionTypedData,
  pokerDomain,
  seedTypedData,
  type ClientMessage,
  type PublicTableState,
  type ServerMessage,
} from "@telcoinpoker/shared";
import { bytesToHex, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TableHub, type ConnectionHandle } from "../../src/table/hub";
import { createHandIdGenerator, TableLoop } from "../../src/table/tableLoop";
import type { TableSink } from "../../src/table/types";
import { FakeLedger, LEDGER } from "./fakeLedger";
import { TEST_LOOP_OPTIONS, until } from "./harness";

class Client {
  readonly inbox: ServerMessage[] = [];
  handle: ConnectionHandle;
  readonly #answered = new Set<string>();
  constructor(
    private readonly hub: TableHub,
    readonly owner = privateKeyToAccount(generatePrivateKey()),
    readonly session = privateKeyToAccount(generatePrivateKey()),
    readonly seat = -1,
    readonly clientKey?: string,
  ) {
    this.handle = this.connect();
  }

  /** How often the hub closed this connection. */
  closes = 0;

  connect(): ConnectionHandle {
    return this.hub.connect(
      {
        send: (m) => {
          this.inbox.push(m);
          void this.react(m);
        },
        close: () => void (this.closes += 1),
      },
      this.clientKey,
    );
  }

  send(msg: ClientMessage | string): Promise<void> {
    return this.handle.receive(typeof msg === "string" ? msg : JSON.stringify(msg, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)));
  }

  async auth(key = this.session): Promise<void> {
    const hello = this.inbox.filter((m) => m.type === "hello").at(-1);
    if (hello?.type !== "hello") throw new Error("no hello");
    await this.send({ type: "auth", owner: this.owner.address, signature: await key.signMessage({ message: hello.authMessage }) });
  }

  private async react(m: ServerMessage): Promise<void> {
    if (this.seat < 0) return;
    const domain = pokerDomain(2017, LEDGER);
    if (m.type === "seedRequest") {
      const playerSeed = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
      const signature = await this.session.signTypedData(seedTypedData(domain, { table: 1, handId: BigInt(m.handId), seat: m.seat, playerSeed }));
      await this.send({ type: "seed", table: 1, handId: m.handId, seat: m.seat, playerSeed, signature });
    }
    const turn = m.type === "state" ? m.state.hand?.turn : undefined;
    if (m.type === "state" && turn && turn.seat === this.seat && !this.#answered.has(`${m.state.hand?.handId}${turn.seq}`)) {
      this.#answered.add(`${m.state.hand?.handId}${turn.seq}`);
      const action = turn.legal.check ? 1 : turn.legal.call !== null ? 2 : 0;
      const deadline = Math.floor(Date.now() / 1000) + 3600;
      const signature = await this.session.signTypedData(
        actionTypedData(domain, { table: 1, handId: BigInt(m.state.hand?.handId ?? "0"), seq: turn.seq, action, amount: 0n, deadline: BigInt(deadline) }),
      );
      await this.send({ type: "action", table: 1, handId: m.state.hand?.handId ?? "0", seq: turn.seq, action, amount: "0", deadline, signature });
    }
  }

  errors(): string[] {
    return this.inbox.flatMap((m) => (m.type === "error" ? [m.code] : []));
  }
  lastState(): PublicTableState | undefined {
    return this.inbox.flatMap((m) => (m.type === "state" ? [m.state] : [])).at(-1);
  }
}

let stop: (() => Promise<void>) | null = null;
afterEach(async () => {
  await stop?.();
  stop = null;
});

function build(offlineGraceMs = TEST_LOOP_OPTIONS.offlineGraceMs): { hub: TableHub; ledger: FakeLedger; loop: TableLoop; a: Client; b: Client } {
  const ledger = new FakeLedger();
  const loops = new Map<number, TableLoop>();
  const ref: { hub: TableHub | null } = { hub: null };
  const sink: TableSink = {
    publish: (t, m) => ref.hub?.publish(t, m),
    sendTo: (o, m) => ref.hub?.sendTo(o, m),
    isOnline: (o) => ref.hub?.isOnline(o) ?? false,
    offlineSince: (o) => ref.hub?.offlineSince(o) ?? null,
    isWatching: (o, t) => ref.hub?.isWatching(o, t) ?? false,
    keepKey: (o, k) => ref.hub?.keepKey(o, k),
  };
  const names = new Map<string, string>();
  const loop = new TableLoop({
    table: 1,
    chain: ledger,
    sink,
    identity: async (o) => (names.has(o.toLowerCase()) ? { username: names.get(o.toLowerCase()) as string, country: "US" } : null),
    handIds: createHandIdGenerator(),
    options: { ...TEST_LOOP_OPTIONS, offlineGraceMs },
  });
  loops.set(1, loop);
  const hub = new TableHub({ chain: ledger, loops, identity: async (o) => (names.has(o.toLowerCase()) ? { username: names.get(o.toLowerCase()) as string, country: "US" } : null) });
  ref.hub = hub;
  const a = new Client(hub, undefined, undefined, 0);
  const b = new Client(hub, undefined, undefined, 1);
  for (const [c, name] of [[a, "alice"], [b, "bob"]] as const) {
    names.set(c.owner.address.toLowerCase(), name);
    ledger.seatPlayer(c.seat, c.owner.address as Address, 500n, c.session.address);
  }
  stop = () => loop.stop();
  return { hub, ledger, loop, a, b };
}

describe("TableHub", () => {
  it("greets, rejects junk and refuses unauthenticated play and a wrong key", async () => {
    const { hub } = build();
    const c = new Client(hub);
    expect(c.inbox[0]?.type).toBe("hello");
    await c.send("not json");
    await c.send({ type: "ping" });
    await c.send({ type: "action", table: 1, handId: "1", seq: 0, action: 1, amount: "0", deadline: 99999999999, signature: `0x${"11".repeat(65)}` });
    await c.send('{"type":"buyIn","table":1,"seat":0,"amount":"-5","nonce":"1","deadline":1,"signature":"0x00"}');
    await c.auth(privateKeyToAccount(generatePrivateKey()));
    expect(c.errors()).toEqual(["BAD_MESSAGE", "NOT_AUTHENTICATED", "BAD_MESSAGE", "AUTH_FAILED"]);
    expect(c.inbox.some((m) => m.type === "pong")).toBe(true);
    await c.send({ type: "watch", table: 9 });
    expect(c.errors().at(-1)).toBe("UNKNOWN_TABLE");
  });

  it("says once per window that a client sends too many messages, and drops the rest", async () => {
    const { ledger, loop } = build();
    let now = 1_000;
    const hub = new TableHub({ chain: ledger, loops: new Map([[1, loop]]), identity: async () => null, now: () => now });
    const c = new Client(hub);
    const flood = async (): Promise<void> => {
      // The 40 messages the window allows, then 100 over the limit.
      for (let i = 0; i < 140; i++) await c.send({ type: "ping" });
    };
    await flood();
    expect(c.errors()).toEqual(["RATE_LIMITED"]);
    now += 5_001;
    await flood();
    expect(c.errors()).toEqual(["RATE_LIMITED", "RATE_LIMITED"]);
    expect(c.inbox.filter((m) => m.type === "pong")).toHaveLength(80);
  });

  it("sends hole cards and seed requests only to the owner; spectators see public state", async () => {
    const { hub, loop, a, b } = build();
    await loop.start();
    const spectator = new Client(hub);
    await spectator.send({ type: "watch", table: 1 });
    await a.auth();
    await b.auth();
    expect(a.inbox.some((m) => m.type === "authed" && m.username === "alice" && m.bot === false)).toBe(true);
    await a.send({ type: "watch", table: 1 });
    await b.send({ type: "watch", table: 1 });
    await until(() => (a.lastState()?.handsPlayed ?? 0) >= 2, "two hands through the hub");

    const types = (c: Client): string[] => c.inbox.map((m) => m.type);
    expect(types(spectator)).not.toContain("hole");
    expect(types(spectator)).not.toContain("seedRequest");
    expect(JSON.stringify(spectator.inbox)).not.toContain("salt");
    for (const c of [a, b]) {
      const holes = c.inbox.flatMap((m) => (m.type === "hole" ? [m] : []));
      expect(holes.length).toBeGreaterThan(0);
      expect(holes.every((h) => h.seat === c.seat)).toBe(true);
    }
    expect(JSON.stringify(spectator.inbox)).not.toContain(a.owner.address.toLowerCase());
    expect(JSON.stringify(spectator.inbox).toLowerCase()).not.toContain(a.owner.address.toLowerCase().slice(2));
  });

  it("gives up a held seat for its own player only", async () => {
    const { hub, ledger, loop } = build();
    ledger.core.config = { ...ledger.core.config, handFee: 10n };
    const c = new Client(hub);
    ledger.seatPlayer(2, c.owner.address as Address, 10n, c.session.address);
    const other = new Client(hub);
    await loop.start();
    await until(() => (loop.state().holds ?? []).length === 1, "the hold");
    await c.auth();
    await other.auth();
    await other.send({ type: "releaseSeat", table: 1 });
    expect(loop.state().holds).toHaveLength(1);
    await c.send({ type: "releaseSeat", table: 1 });
    expect(loop.state().holds).toEqual([]);
  });

  it("hands a claim on a seat to the table, from a proven session key only", async () => {
    const { loop, a } = build();
    await loop.start();
    await a.send({ type: "claimSeat", table: 1, seat: 1 });
    expect(a.errors()).toEqual(["NOT_AUTHENTICATED"]);
    await a.auth();
    await a.send({ type: "claimSeat", table: 1, seat: 1 });
    // The table's own answer: the message reached the loop.
    expect(a.inbox.at(-1)).toEqual({ type: "error", code: "REJECTED", message: "You already have a seat or a request at this table.", table: 1 });
  });

  it("names the table of the message it refuses, and none for an error about the connection", async () => {
    const { a } = build();
    await a.send("not json");
    expect(a.inbox.at(-1)).toEqual({ type: "error", code: "BAD_MESSAGE", message: "Not JSON." });
    await a.send({ type: "claimSeat", table: 1, seat: 1 });
    expect(a.inbox.at(-1)).toMatchObject({ code: "NOT_AUTHENTICATED", table: 1 });
    await a.send({ type: "watch", table: 9 });
    expect(a.inbox.at(-1)).toMatchObject({ code: "UNKNOWN_TABLE", table: 9 });
  });

  const unchecked: ServerMessage = { type: "error", code: "AUTH_FAILED", message: "The table could not check your session key just now. Prove it again." };

  it("answers a proof whose session key read fails, and takes a later one", async () => {
    const { ledger, a } = build();
    vi.spyOn(ledger, "activeSessionKey").mockRejectedValueOnce(new Error("rpc down"));
    await expect(a.auth()).rejects.toThrow("rpc down");
    expect(a.inbox.slice(1)).toEqual([unchecked]);
    await a.auth();
    expect(a.inbox.at(-1)).toMatchObject({ type: "authed", owner: a.owner.address });
  });

  it("takes a proof whose username read fails, without a name", async () => {
    const { ledger, loop, a } = build();
    const hub = new TableHub({ chain: ledger, loops: new Map([[1, loop]]), identity: () => Promise.reject(new Error("db down")) });
    const c = new Client(hub, a.owner, a.session);
    await loop.start();
    await expect(c.auth()).rejects.toThrow("db down");
    expect(c.inbox.find((m) => m.type === "authed")).toEqual({ type: "authed", owner: a.owner.address, username: null, bot: false });
    expect(c.errors()).toEqual([]);
    await c.send({ type: "claimSeat", table: 1, seat: 1 });
    // The table's own answer: the message reached the loop.
    expect(c.errors()).toEqual(["REJECTED"]);
  });

  it("replays state to a reconnecting owner and counts it online again", async () => {
    const { hub, loop, a } = build();
    await loop.start();
    await a.auth();
    expect(hub.isOnline(a.owner.address)).toBe(true);
    a.handle.closed();
    expect(hub.isOnline(a.owner.address)).toBe(false);
    a.handle = a.connect();
    await a.auth();
    await a.send({ type: "watch", table: 1 });
    expect(hub.isOnline(a.owner.address)).toBe(true);
    expect(a.lastState()?.table).toBe(1);
  });

  it("counts an owner as watching a table only through a proven connection that watches it", async () => {
    const { hub, loop, a } = build();
    await loop.start();
    const owner = a.owner.address;
    await a.send({ type: "watch", table: 1 });
    expect(hub.isWatching(owner, 1)).toBe(false);
    await a.auth();
    expect(hub.isWatching(owner, 1)).toBe(true);
    expect(hub.isWatching(owner, 2)).toBe(false);
    a.handle.closed();
    expect(hub.isWatching(owner, 1)).toBe(false);
  });

  describe("a removal its owner missed", () => {
    const missed: ServerMessage = {
      type: "error",
      code: "REMOVED",
      message: "You were offline for a minute, so you were removed from the table. Your chips are in your lobby balance.",
      table: 1,
    };
    const notices = (c: Client): ServerMessage[] => c.inbox.filter((m) => m.type === "error" && m.code === "REMOVED");

    /** Both seated players never connect, so the table removes them. */
    async function removed(): Promise<ReturnType<typeof build>> {
      const built = build(50);
      await built.loop.start();
      await until(() => built.ledger.core.seats.size === 0 && built.loop.state().seats.length === 0, "both removals");
      return built;
    }

    it("is told once, after the proof, to the first connection watching its table", async () => {
      const { hub, a } = await removed();
      await a.send({ type: "watch", table: 1 });
      expect(notices(a)).toEqual([]);
      await a.auth();
      const second = new Client(hub, a.owner, a.session);
      await second.send({ type: "watch", table: 1 });
      await second.auth();
      await a.send({ type: "watch", table: 1 });
      expect(notices(a)).toEqual([missed]);
      expect(notices(second)).toEqual([]);
      const types = a.inbox.map((m) => m.type);
      expect(types.slice(types.indexOf("authed"), types.indexOf("authed") + 3)).toEqual(["authed", "state", "error"]);
    });

    it("is told on the watch of a connection that proved its owner first, after the state", async () => {
      const { b } = await removed();
      await b.auth();
      expect(notices(b)).toEqual([]);
      await b.send({ type: "watch", table: 1 });
      expect(notices(b)).toEqual([missed]);
      expect(b.inbox.slice(-2).map((m) => m.type)).toEqual(["state", "error"]);
    });

    it("stays while the connection watches only another table", async () => {
      const { ledger, loop, a } = await removed();
      const other = new TableLoop({
        table: 2,
        chain: ledger,
        sink: { publish: () => undefined, sendTo: () => undefined, isOnline: () => false, isWatching: () => false, offlineSince: () => null, keepKey: () => undefined },
        identity: async () => null,
        handIds: createHandIdGenerator(),
        options: TEST_LOOP_OPTIONS,
      });
      const hub = new TableHub({ chain: ledger, loops: new Map([[1, loop], [2, other]]), identity: async () => null });
      const elsewhere = new Client(hub, a.owner, a.session);
      await elsewhere.send({ type: "watch", table: 2 });
      await elsewhere.auth();
      expect(notices(elsewhere)).toEqual([]);
      const later = new Client(hub, a.owner, a.session);
      await later.auth();
      await later.send({ type: "watch", table: 1 });
      expect(notices(later)).toEqual([missed]);
    });

    it("is not used up by a connection that closed while it proved its owner", async () => {
      const { ledger, loop, a } = await removed();
      let answer: () => void = () => undefined;
      const slow = new Promise<null>((resolve) => (answer = () => resolve(null)));
      const identity = vi.fn(() => slow);
      const hub = new TableHub({ chain: ledger, loops: new Map([[1, loop]]), identity });
      const gone = new Client(hub, a.owner, a.session);
      await gone.send({ type: "watch", table: 1 });
      const proof = gone.auth();
      await until(() => identity.mock.calls.length === 1, "the username read");
      gone.handle.closed();
      answer();
      await proof;
      expect(loop.takeMissedRemoval(a.owner.address)).toBe(missed.type === "error" ? missed.message : "");
    });
  });

  it("knows since when an owner is offline: from its last connection to close, not an earlier one", async () => {
    const { ledger, loop, a, b } = build();
    let now = 1_000;
    const hub = new TableHub({ chain: ledger, loops: new Map([[1, loop]]), identity: async () => null, now: () => now });
    const connected = async (): Promise<Client> => {
      const c = new Client(hub, a.owner, a.session);
      await c.auth();
      return c;
    };
    const owner = a.owner.address;
    const first = await connected();
    const second = await connected();
    expect(hub.offlineSince(owner)).toBeNull();
    now = 2_000;
    first.handle.closed();
    expect(hub.offlineSince(owner)).toBeNull();
    now = 3_000;
    second.handle.closed();
    now = 4_000;
    expect(hub.offlineSince(owner)).toBe(3_000);
    const third = await connected();
    expect(hub.offlineSince(owner)).toBeNull();
    now = 5_000;
    third.handle.closed();
    expect(hub.offlineSince(owner)).toBe(5_000);
    expect(hub.offlineSince(b.owner.address)).toBeNull(); // never connected to this hub
  });
});

describe("TableHub: a replaced session key", () => {
  const signedOut: ServerMessage = {
    type: "error",
    code: "AUTH_FAILED",
    message: "Your session key was replaced, so this page was signed out of the table. It connects again and proves the key it holds.",
  };
  const hole: ServerMessage = { type: "hole", table: 1, handId: "7", seat: 0, cards: [1, 2], salt: `0x${"22".repeat(32)}` };

  function replacing() {
    const built = build();
    const { hub, ledger, a, b } = built;
    const next = privateKeyToAccount(generatePrivateKey());
    const replace = (): void => void ledger.core.keys.set(a.owner.address.toLowerCase(), next.address);
    /** Another connection of `a`'s owner. */
    const another = (): Client => new Client(hub, a.owner, a.session);
    const holes = (c: Client): number => c.inbox.filter((m) => m.type === "hole").length;
    const notices = (c: Client): ServerMessage[] => c.inbox.filter((m) => m.type === "error");
    return { ...built, a, b, next, replace, another, holes, notices };
  }

  it("signs out the connections of the old key when a page proves the new one", async () => {
    const { hub, a, b, next, replace, another, holes, notices } = replacing();
    const second = another();
    await a.auth();
    await second.auth();
    await b.auth();
    replace();
    const third = another();
    await third.auth(next);
    expect(notices(a)).toEqual([signedOut]);
    expect(notices(second)).toEqual([signedOut]);
    expect(notices(third)).toEqual([]);
    // Closed, so the page connects again and proves the key it holds: a page that was signed out by a stale read recovers by itself.
    expect([a.closes, second.closes, third.closes, b.closes]).toEqual([1, 1, 0, 0]);
    hub.sendTo(a.owner.address, hole);
    expect([holes(a), holes(second), holes(third)]).toEqual([0, 0, 1]);
    expect(hub.isOnline(a.owner.address)).toBe(true);
    expect(notices(b)).toEqual([]);
    hub.sendTo(b.owner.address, hole);
    expect(holes(b)).toBe(1);
  });

  it("keeps the connections on the active key, and signs out every other one, which starts the offline clock", async () => {
    const { hub, a, next, another, notices } = replacing();
    const second = another();
    await a.auth();
    await second.auth();
    hub.keepKey(a.owner.address, a.session.address.toLowerCase() as Address);
    expect([notices(a), notices(second)]).toEqual([[], []]);
    expect(hub.isOnline(a.owner.address)).toBe(true);
    hub.keepKey(a.owner.address, next.address);
    expect([notices(a), notices(second)]).toEqual([[signedOut], [signedOut]]);
    expect(hub.isOnline(a.owner.address)).toBe(false);
    expect(hub.offlineSince(a.owner.address)).not.toBeNull();
  });

  it("takes a new proof with the new key on the same socket, and sends to it again", async () => {
    const { hub, a, next, replace, holes } = replacing();
    await a.auth();
    replace();
    hub.keepKey(a.owner.address, next.address);
    await a.auth(next);
    expect(a.inbox.at(-1)).toMatchObject({ type: "authed", owner: a.owner.address });
    hub.sendTo(a.owner.address, hole);
    expect(holes(a)).toBe(1);
  });

  it("gives no cards to a proof that was signed out while its username was read", async () => {
    const { ledger, loop, a, next } = replacing();
    let answer: () => void = () => undefined;
    const slow = new Promise<null>((resolve) => (answer = () => resolve(null)));
    const identity = vi.fn(() => slow);
    const hub = new TableHub({ chain: ledger, loops: new Map([[1, loop]]), identity });
    const replay = vi.spyOn(loop, "replayFor").mockReturnValue([hole]);
    const c = new Client(hub, a.owner, a.session);
    await c.send({ type: "watch", table: 1 });
    replay.mockClear();
    const proof = c.auth();
    await until(() => identity.mock.calls.length === 1, "the username read");
    hub.keepKey(a.owner.address, next.address);
    answer();
    await proof;
    expect(replay).not.toHaveBeenCalled();
    expect(c.inbox.at(-1)).toEqual(signedOut);
  });
});

describe("TableHub: failed session-key proofs", () => {
  const WRONG = "That is not the active session key of that owner.";
  const TOO_MANY = "Too many failed proofs from this address. Try again in a minute.";
  const BUSY = "A proof is already being checked.";

  function proving() {
    const { ledger, loop, a } = build();
    const clock = { now: 1_000 };
    const hub = new TableHub({ chain: ledger, loops: new Map([[1, loop]]), identity: async () => null, now: () => clock.now });
    const read = vi.spyOn(ledger, "activeSessionKey");
    const client = (key?: string): Client => new Client(hub, a.owner, a.session, -1, key);
    return { clock, read, client };
  }

  const wrong = privateKeyToAccount(generatePrivateKey());
  const fail = async (c: Client, times: number): Promise<void> => {
    for (let i = 0; i < times; i++) await c.auth(wrong);
  };
  const messages = (c: Client): string[] => c.inbox.flatMap((m) => (m.type === "error" ? [m.message] : []));
  const authed = (c: Client): number => c.inbox.filter((m) => m.type === "authed").length;

  it("stops reading the chain after 10 failed proofs", async () => {
    const { read, client } = proving();
    const c = client("one");
    await fail(c, 12);
    expect(read).toHaveBeenCalledTimes(10);
    expect(messages(c)).toEqual([...Array<string>(10).fill(WRONG), TOO_MANY, TOO_MANY]);
    expect(c.errors()).toEqual(Array<string>(12).fill("AUTH_FAILED"));
  });

  it("shares the budget between connections of one client key, and only those", async () => {
    const { read, client } = proving();
    const first = client("one");
    const second = client("one");
    await fail(first, 5);
    await fail(second, 5);
    await fail(first, 1);
    await fail(second, 1);
    expect(messages(first).at(-1)).toBe(TOO_MANY);
    expect(messages(second).at(-1)).toBe(TOO_MANY);
    const other = client("two");
    await fail(other, 1);
    expect(messages(other)).toEqual([WRONG]);
    expect(read).toHaveBeenCalledTimes(11);
  });

  it("keeps the budget per connection when no client key is given", async () => {
    const { client } = proving();
    const first = client();
    await fail(first, 11);
    expect(messages(first).at(-1)).toBe(TOO_MANY);
    const second = client();
    await fail(second, 1);
    expect(messages(second)).toEqual([WRONG]);
  });

  it("checks a proof again once the window has passed", async () => {
    const { clock, read, client } = proving();
    const c = client("one");
    await fail(c, 10);
    clock.now += 60_000;
    await c.auth();
    expect(messages(c).at(-1)).toBe(TOO_MANY);
    expect(authed(c)).toBe(0);
    clock.now += 1;
    await c.auth();
    expect(authed(c)).toBe(1);
    expect(read).toHaveBeenCalledTimes(11);
  });

  it("counts no successful proof, and lets one reset nothing", async () => {
    const { read, client } = proving();
    const c = client("one");
    await fail(c, 9);
    for (let i = 0; i < 11; i++) await c.auth();
    expect(authed(c)).toBe(11);
    await fail(c, 2);
    expect(messages(c).slice(-2)).toEqual([WRONG, TOO_MANY]);
    expect(read).toHaveBeenCalledTimes(21);
  });

  it("checks one proof at a time on a connection", async () => {
    const { read, client } = proving();
    let release = (): void => undefined;
    const c = client("one");
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(c.session.address);
        }),
    );
    const first = c.auth();
    await until(() => read.mock.calls.length === 1, "the first key read");
    await c.auth();
    expect(messages(c)).toEqual([BUSY]);
    expect(read).toHaveBeenCalledTimes(1);
    release();
    await first;
    expect(authed(c)).toBe(1);
    await c.auth();
    expect(read).toHaveBeenCalledTimes(2);
    expect(authed(c)).toBe(2);
  });

  it("does not count a key read that throws", async () => {
    const { read, client } = proving();
    const c = client("one");
    for (let i = 0; i < 11; i++) {
      read.mockRejectedValueOnce(new Error("rpc down"));
      await expect(c.auth()).rejects.toThrow("rpc down");
    }
    expect(read).toHaveBeenCalledTimes(11);
    await fail(c, 11);
    expect(read).toHaveBeenCalledTimes(21);
    expect(messages(c).slice(-2)).toEqual([WRONG, TOO_MANY]);
  });
});
