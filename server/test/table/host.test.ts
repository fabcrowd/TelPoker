// The host: an account that holds an admin pass acts at once at any table, seated or not (PLAN 3.12 "Votes", 3.15).
import type { ClientHostActMessage, ServerMessage } from "@telcoinpoker/shared";
import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it } from "vitest";
import { createTableHosts, HOST_RATE_MAX, type TableHosts } from "../../src/table/host";
import { TableHub } from "../../src/table/hub";
import { setup, TestPlayer, until, type PlayerSpec, type Scenario, type SetupOptions } from "./harness";

const addr = (n: number): Address => `0x${n.toString(16).padStart(40, "0")}` as Address;
const HOST = addr(0xad);

describe("who is a host", () => {
  function make(holders: () => Promise<readonly Address[]>) {
    const clock = { now: 1_000_000 };
    let reads = 0;
    const hosts = createTableHosts({ holders: () => ((reads += 1), holders()) }, () => clock.now, () => undefined);
    return { clock, hosts, reads: () => reads };
  }

  it("is nobody without the setting", async () => {
    expect(await createTableHosts(null).isHost(HOST)).toBe(false);
  });

  it("reads the holders once in about 20 seconds, in any letter case", async () => {
    const t = make(async () => [HOST]);
    expect(await t.hosts.isHost(HOST.toUpperCase().replace("0X", "0x") as Address)).toBe(true);
    expect(await t.hosts.isHost(addr(1))).toBe(false);
    expect(t.reads()).toBe(1);
    t.clock.now += 21_000;
    await t.hosts.isHost(HOST);
    expect(t.reads()).toBe(2);
  });

  it("keeps an earlier answer for at most a minute when the read fails, then nobody is host", async () => {
    let fail = false;
    const t = make(async () => {
      if (fail) throw new Error("rpc down");
      return [HOST];
    });
    expect(await t.hosts.isHost(HOST)).toBe(true);
    fail = true;
    t.clock.now += 59_000;
    expect(await t.hosts.isHost(HOST)).toBe(true);
    t.clock.now += 2_000;
    expect(await t.hosts.isHost(HOST)).toBe(false);
  });

  it("refuses a holder taken off the list, or whose pass is gone, after the refresh time", async () => {
    let holders: Address[] = [HOST, addr(2)];
    const t = make(async () => holders);
    expect(await t.hosts.isHost(HOST)).toBe(true);
    expect(await t.hosts.isHost(addr(2))).toBe(true);
    // Taken off: another account is left on the list. A pass that is gone (burned, expired) leaves the list the same way.
    holders = [addr(2)];
    t.clock.now += 21_000;
    expect(await t.hosts.isHost(HOST)).toBe(false);
    holders = [];
    t.clock.now += 21_000;
    expect(await t.hosts.isHost(addr(2))).toBe(false);
  });

  it("limits how often one account may act", () => {
    const t = make(async () => [HOST]);
    for (let i = 0; i < HOST_RATE_MAX; i++) expect(t.hosts.allow(HOST)).toBe(true);
    expect(t.hosts.allow(HOST)).toBe(false);
    expect(t.hosts.allow(addr(1))).toBe(true);
    t.clock.now += 60_000;
    expect(t.hosts.allow(HOST)).toBe(true);
  });
});

const open: Scenario[] = [];
afterEach(async () => {
  for (const s of open.splice(0)) await s.loop.stop(0);
});

type Act = ClientHostActMessage["act"];
type Press = { kind: "raiseBlinds" | "lowerBlinds" | "resetBlinds"; level?: number } | Extract<Act, { kind: "removeBot" | "addBot" }>;

/** People from seat 0, then seated bots. No hand opens, unless `live`: the second person or the bot is offline. */
async function table({ people = 2, seated = 1, live = false, ...options }: { people?: number; seated?: number; live?: boolean } & SetupOptions = {}) {
  const houseBots = new Set<string>();
  const specs: PlayerSpec[] = Array.from({ length: people + seated }, (_, seat) => ({ seat, stack: 5_000n, silentSeed: !live, silentAction: true }));
  const logged: { obj: object; msg: string }[] = [];
  const logger = { info: (obj: object, msg: string) => void logged.push({ obj, msg }), warn: () => undefined, error: () => undefined };
  const s = setup(specs, { offlineGraceMs: 3_600_000, ...options, config: { maxSeats: 6, ...options.config }, houseBots }, undefined, logger);
  open.push(s);
  for (let i = people; i < people + seated; i++) houseBots.add((s.players[i] as TestPlayer).address.toLowerCase());
  for (let i = 1; i < people + seated; i++) (s.players[i] as TestPlayer).online = live;
  const spare = new TestPlayer({ seat: -1, stack: 0n }, "spare", { sink: s.sink });
  houseBots.add(spare.address.toLowerCase());
  // One more than the two wanted at the start, so that the table has room in its wish for another.
  houseBots.add(addr(0xb07));
  await s.loop.start();
  // A change of the blinds names the level the host saw: by default the one the table shows now.
  const act = (a: Press, by: Address = HOST) =>
    s.loop.hostAct(by, { type: "hostAct", table: 1, act: a.kind === "addBot" || a.kind === "removeBot" ? a : { level: s.loop.state().votes!.level ?? 0, ...a } });
  return { ...s, logged, act, votes: () => s.loop.state().votes! };
}

const bigBlind = (s: Scenario): bigint => BigInt(s.loop.state().rules.bigBlind);

describe("a host at a table with an opening planned", () => {
  it("still sets the blinds and removes a bot, and no bot the opening keeps out joins", async () => {
    const startsAtMs = Date.now() + 3_600_000;
    const event = () => ({ id: 1, table: 1, kind: "open" as const, name: "Opening", closesAtMs: Date.now() - 1_000, startsAtMs, createdAtMs: 0, startedAtMs: null, finishedAtMs: null, calledOffAtMs: null, callOffReason: null, minPlayers: null, levelMinutes: null, winner: null, results: [] });
    const s = await table({ event });
    const start = bigBlind(s);
    expect(s.act({ kind: "raiseBlinds" })).toEqual({ ok: true });
    await until(() => bigBlind(s) === start * 2n, "doubled");
    expect(s.act({ kind: "addBot" })).toMatchObject({ ok: false, message: expect.stringContaining("This table opens at") });
    expect(s.act({ kind: "removeBot", seat: 2 })).toEqual({ ok: true });
  });
});

describe("what a host does, seated or not", () => {
  it("doubles, halves and resets the blinds without a vote, and says so to everybody", async () => {
    const s = await table();
    const start = bigBlind(s);
    expect(s.act({ kind: "raiseBlinds" })).toEqual({ ok: true });
    await until(() => bigBlind(s) === start * 2n, "doubled");
    expect(s.votes().hostAct).toMatchObject({ act: "raiseBlinds", bot: null });
    expect(s.votes()).toMatchObject({ level: 1 });
    expect(s.act({ kind: "raiseBlinds" })).toEqual({ ok: true });
    await until(() => bigBlind(s) === start * 4n, "doubled again");
    expect(s.act({ kind: "lowerBlinds" })).toEqual({ ok: true });
    await until(() => bigBlind(s) === start * 2n, "halved");
    expect(s.act({ kind: "resetBlinds" })).toEqual({ ok: true });
    await until(() => bigBlind(s) === start, "reset");
    expect(s.act({ kind: "lowerBlinds" })).toMatchObject({ ok: false, code: "REJECTED" });
    expect(s.logged).toContainEqual({ msg: "host action", obj: expect.objectContaining({ table: 1, host: HOST, act: "raiseBlinds" }) });
  });

  it("removes a bot and brings one back", async () => {
    const s = await table();
    expect(s.act({ kind: "removeBot", seat: 2 })).toEqual({ ok: true });
    expect(s.votes().hostAct).toMatchObject({ act: "removeBot", bot: "carol" });
    await until(() => !s.loop.state().seats.some((x) => x.seat === 2), "removed");
    const wanted = s.loop.state().bots!.wanted;
    expect(s.act({ kind: "addBot", seat: 2 })).toEqual({ ok: true });
    expect(s.loop.state().bots).toMatchObject({ wanted: wanted + 1, seats: [2] });
  });

  it("ends a running vote by acting", async () => {
    const s = await table();
    (s.players[1] as TestPlayer).online = true;
    s.loop.startVote((s.players[0] as TestPlayer).address, { type: "startVote", table: 1, motion: { kind: "raiseBlinds" } });
    expect(s.votes().open).not.toBeNull();
    expect(s.act({ kind: "removeBot", seat: 2 })).toEqual({ ok: true });
    expect(s.votes().open).toBeNull();
    // Said to everybody, and only of an action that did end one.
    expect(s.votes().hostAct).toMatchObject({ endedVote: true });
    expect(s.act({ kind: "raiseBlinds" })).toEqual({ ok: true });
    expect(s.votes().hostAct?.endedVote).toBeUndefined();
  });

  it("is not overwritten by a vote that passes while its change of the blinds is still pending", async () => {
    const s = await table();
    const start = bigBlind(s);
    expect(s.act({ kind: "raiseBlinds" })).toEqual({ ok: true });
    await until(() => bigBlind(s) === start * 2n, "doubled");
    // The chain does not take the next level yet: the halving stays pending.
    s.ledger.setBlindLevel = () => Promise.resolve(null);
    expect(s.act({ kind: "lowerBlinds" })).toEqual({ ok: true });
    (s.players[1] as TestPlayer).online = true;
    s.loop.startVote((s.players[0] as TestPlayer).address, { type: "startVote", table: 1, motion: { kind: "raiseBlinds" } });
    // The vote doubles the blinds the host set, not the ones still on the chain, and the page is told those amounts.
    expect(s.votes().nextBlinds?.bigBlind).toBe((start * 2n).toString());
    expect(s.votes().open?.blinds?.bigBlind).toBe((start * 2n).toString());
    const vote = s.votes().open!.id;
    expect(s.loop.castVote((s.players[1] as TestPlayer).address, { type: "castVote", table: 1, voteId: vote, yes: true })).toEqual({ ok: true });
    expect(s.votes()).toMatchObject({ level: 1, last: { passed: true } });
  });

  it("is held to the table's limits and takes nothing from a person", async () => {
    const s = await table();
    expect(s.act({ kind: "removeBot", seat: 0 })).toMatchObject({ ok: false, message: "There is no bot in that seat." });
    expect(s.act({ kind: "addBot", seat: 0 })).toMatchObject({ ok: false, message: "That seat is not free." });
    const c = s.ledger.core.config;
    let highest = 0;
    while (highest < 30 && s.act({ kind: "raiseBlinds" }).ok) highest += 1;
    expect(c.bigBlind * (1n << BigInt(highest)) * 20n <= c.maxBuyIn).toBe(true);
    expect(s.act({ kind: "raiseBlinds" })).toMatchObject({ ok: false, code: "REJECTED" });
  });

  it("never doubles twice for one sight of the blinds", async () => {
    const s = await table();
    const start = bigBlind(s);
    expect(s.act({ kind: "raiseBlinds", level: 0 })).toEqual({ ok: true });
    const changed = { ok: false, code: "REJECTED", message: "The blinds have just changed." };
    // A second click, or a second host, before and after the chain has the new level.
    expect(s.act({ kind: "raiseBlinds", level: 0 })).toMatchObject(changed);
    await until(() => bigBlind(s) === start * 2n, "doubled");
    expect(s.act({ kind: "raiseBlinds", level: 0 })).toMatchObject(changed);
    expect(s.act({ kind: "resetBlinds", level: 0 })).toMatchObject(changed);
    await s.loop.stop();
    expect(bigBlind(s)).toBe(start * 2n);
  });

  it("takes a second press on the same bot or seat as nothing", async () => {
    const s = await table();
    expect(s.act({ kind: "removeBot", seat: 2 })).toEqual({ ok: true });
    const wanted = s.loop.state().bots!.wanted;
    expect(s.act({ kind: "removeBot", seat: 2 })).toMatchObject({ ok: false });
    expect(s.loop.state().bots!.wanted).toBe(wanted);
    await until(() => !s.loop.state().seats.some((x) => x.seat === 2), "removed");
    expect(s.act({ kind: "addBot", seat: 2 })).toEqual({ ok: true });
    expect(s.act({ kind: "addBot", seat: 2 })).toMatchObject({ ok: false });
    expect(s.loop.state().bots).toMatchObject({ wanted: wanted + 1, seats: [2] });
  });

  it.each([
    ["the blinds", { kind: "raiseBlinds" } as const, "setBlindLevel" as const],
    ["a bot sent away", { kind: "removeBot", seat: 2 } as const, "removeSeat" as const],
    ["a bot asked for", { kind: "addBot", seat: 3 } as const, null],
  ])("leaves a hand in play alone: %s", async (_what, press, write) => {
    const s = await table({ live: true, config: { actTimeout: 1 } });
    await until(() => (s.loop.state().hand?.turn ?? null) !== null, "a hand in play");
    const handId = s.loop.state().hand!.handId;
    const inPlay = () => ({ blinds: bigBlind(s), seats: s.loop.state().seats.map((x) => [x.seat, x.leaving]) });
    const before = inPlay();
    expect(s.act(press)).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 60));
    expect(s.loop.state().hand?.handId).toBe(handId);
    expect(inPlay()).toEqual(before);
    if (write !== null) {
      expect(s.ledger.core.sent).not.toContain(write);
      await until(() => s.ledger.core.sent.includes(write), "the change on the chain");
      expect(s.ledger.core.hands.get(BigInt(handId))?.done).not.toBeUndefined();
    }
  }, 15_000);

  it("changes no blinds and calls no bot while nobody is seated", async () => {
    const s = await table({ people: 0, seated: 1 });
    expect(s.act({ kind: "raiseBlinds" })).toMatchObject({ ok: false, code: "REJECTED" });
    expect(s.act({ kind: "addBot" })).toMatchObject({ ok: false, code: "REJECTED" });
  });
});

describe("on the game channel", () => {
  async function channel(hosts: TableHosts | undefined, hostCheckMs?: number) {
    const s = await table();
    const hub = new TableHub({ chain: s.ledger, loops: new Map([[1, s.loop]]), identity: async () => null, hosts, hostCheckMs });
    const connect = async (who = privateKeyToAccount(generatePrivateKey()), prove = true) => {
      const inbox: ServerMessage[] = [];
      const handle = hub.connect({ send: (m) => void inbox.push(m), close: () => undefined });
      const send = (m: object) => handle.receive(JSON.stringify(m));
      if (prove) {
        const session = privateKeyToAccount(generatePrivateKey());
        s.ledger.core.keys.set(who.address.toLowerCase(), session.address);
        const hello = inbox[0] as Extract<ServerMessage, { type: "hello" }>;
        await send({ type: "auth", owner: who.address, signature: await session.signMessage({ message: hello.authMessage }) });
      }
      const act = () => send({ type: "hostAct", table: 1, act: { kind: "raiseBlinds", level: 0 } });
      const lastError = () => inbox.filter((m) => m.type === "error").at(-1);
      return { inbox, act, lastError, owner: who.address };
    };
    return { ...s, connect };
  }

  const only = (who: Address): TableHosts => createTableHosts({ holders: async () => [who] });

  it("tells a holder that they are the host, and takes their action", async () => {
    const me = privateKeyToAccount(generatePrivateKey());
    const s = await channel(only(me.address));
    const c = await s.connect(me);
    await until(() => c.inbox.some((m) => m.type === "host" && m.host), "told");
    await c.act();
    expect(s.votes().hostAct).toMatchObject({ act: "raiseBlinds" });
  });

  /** A hub that looks at its hosts every few milliseconds, over a list and a clock the test sets. */
  async function watched() {
    const me = privateKeyToAccount(generatePrivateKey());
    const clock = { now: 1_000_000 };
    const list = { holders: [me.address] as Address[], fail: false, reads: 0 };
    const reader = {
      holders: async () => {
        list.reads += 1;
        if (list.fail) throw new Error("rpc down");
        return list.holders;
      },
    };
    const s = await channel(createTableHosts(reader, () => clock.now), 5);
    const flags = (c: { inbox: ServerMessage[] }) => c.inbox.flatMap((m) => (m.type === "host" ? [m.host] : []));
    const rounds = () => new Promise((r) => setTimeout(r, 40));
    return { ...s, me, clock, list, flags, rounds };
  }

  it("tells a connected host, once, when a new list no longer names them, and nobody else", async () => {
    const t = await watched();
    const stays = privateKeyToAccount(generatePrivateKey());
    t.list.holders = [t.me.address, stays.address];
    const first = await t.connect(t.me);
    const second = await t.connect(stays);
    const other = await t.connect();
    await until(() => t.flags(first).length === 1 && t.flags(second).length === 1, "told");
    await t.rounds();
    expect(t.list.reads).toBe(1);
    t.list.holders = [stays.address];
    t.clock.now += 21_000;
    await until(() => t.flags(first).length === 2, "told that it ended");
    await t.rounds();
    expect([t.flags(first), t.flags(second), t.flags(other)]).toEqual([[true, false], [true], []]);
    // One read for all the connections together.
    expect(t.list.reads).toBe(2);
    t.list.holders = [t.me.address, stays.address];
    t.clock.now += 21_000;
    await until(() => t.flags(first).length === 3, "a host again");
    expect([t.flags(first), t.flags(second)]).toEqual([[true, false, true], [true]]);
  });

  it("counts a read that has failed past its limit as no host", async () => {
    const t = await watched();
    const c = await t.connect(t.me);
    await until(() => t.flags(c).length === 1, "told");
    t.list.fail = true;
    t.clock.now += 59_000;
    await t.rounds();
    expect(t.flags(c)).toEqual([true]);
    t.clock.now += 3_000;
    await until(() => t.flags(c).length === 2, "told that it ended");
    expect(t.flags(c)).toEqual([true, false]);
  });

  it("refuses everybody else with a clear error, and a connection that proved nothing", async () => {
    const s = await channel(only(HOST));
    const stranger = await s.connect();
    await stranger.act();
    expect(stranger.lastError()).toMatchObject({ code: "REJECTED", message: "Only the host, who holds the admin pass, can do that." });
    expect(stranger.inbox.some((m) => m.type === "host" && m.host)).toBe(false);
    const spectator = await s.connect(undefined, false);
    await spectator.act();
    expect(spectator.lastError()).toMatchObject({ code: "NOT_AUTHENTICATED" });
    expect(s.votes().hostAct).toBeUndefined();
  });

  it.each([
    ["replaced", privateKeyToAccount(generatePrivateKey()).address],
    ["revoked or expired", null],
  ])("refuses a host whose session key was %s since the proof", async (_how, key) => {
    const me = privateKeyToAccount(generatePrivateKey());
    const s = await channel(only(me.address));
    const c = await s.connect(me);
    if (key === null) s.ledger.core.keys.delete(me.address.toLowerCase());
    else s.ledger.core.keys.set(me.address.toLowerCase(), key);
    await c.act();
    expect(c.lastError()).toMatchObject({ code: "AUTH_FAILED", message: expect.stringContaining("Your session key was replaced") });
    expect(s.votes().hostAct).toBeUndefined();
    await c.act();
    expect(c.lastError()).toMatchObject({ code: "NOT_AUTHENTICATED" });
  });

  it("refuses everybody at a server without the setting", async () => {
    const s = await channel(undefined);
    const c = await s.connect();
    await c.act();
    expect(c.lastError()).toMatchObject({ code: "REJECTED" });
  });

  it("limits the rate", async () => {
    const s = await channel(only(HOST));
    const c = await s.connect();
    for (let i = 0; i <= HOST_RATE_MAX; i++) await c.act();
    expect(c.lastError()).toMatchObject({ code: "RATE_LIMITED" });
  });
});
