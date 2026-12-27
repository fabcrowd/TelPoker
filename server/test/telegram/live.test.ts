// The live updates of a game that is going on: a few in an evening, one at a time, and never close to another post.
import { describe, expect, it } from "vitest";
import { buttons, FakeClock, GROUP, harness, WEB, type Options } from "./harness";

const MIN = 60_000;
const HOUR = 60 * MIN;
const CHIP = 10n ** 11n;
const START = Date.UTC(2027, 0, 15, 18);
const NOTE = "\nTest chips have no value.";

type Seat = { seat: number; bot: boolean; staff?: boolean; username: string };
const people = (n: number, from = 0): Seat[] => Array.from({ length: n }, (_, i) => ({ seat: from + i, bot: false, username: `Secret_${from + i}` }));
const bots = (n: number, from = 0): Seat[] => people(n, from).map((s) => ({ ...s, bot: true }));

type Pot = { hand: string; pot: string; players: number };
const pot = (hand: number, chips: bigint): Pot => ({ hand: String(hand), pot: (chips * CHIP).toString(), players: 2 });

const table = (id: number, seats: Seat[] = [], extra: Record<string, unknown> = {}) => ({
  id,
  name: `Table ${id}`,
  smallBlind: (500n * CHIP).toString(),
  bigBlind: (1_000n * CHIP).toString(),
  minBuyIn: (10_000n * CHIP).toString(),
  maxBuyIn: (200_000n * CHIP).toString(),
  maxSeats: 6,
  seats,
  status: "running",
  claims: [],
  held: [],
  pots: [] as Pot[],
  stats: { handsSettled: 0, handsPerHour: null as number | null, avgPotBb: null },
  event: null as unknown,
  ...extra,
});

const event = (startsAtMs: number, extra: Record<string, unknown> = {}) => ({
  id: 1, table: 4, kind: "open", name: "Late game", startsAtMs, closesAtMs: startsAtMs - HOUR, createdAtMs: START - 24 * HOUR,
  startedAtMs: null, finishedAtMs: null, calledOffAtMs: null, callOffReason: null, levelMinutes: null, minPlayers: null, winner: null, results: [], ...extra,
});

interface Message {
  at: number;
  text: string;
  silent: boolean;
  live: boolean;
}

/** A live update, told from the bot's other posts by its words. */
const isLive = (text: string): boolean => /^(Table \d+ (is still going|has been going)|\d+ players are at Table|One seat left at Table)/.test(text);

async function room(tables: object[], options: Options = {}, start = START) {
  const clock = new FakeClock();
  clock.time = start;
  const state = { tables, events: [] as object[], down: false };
  const stop = new AbortController();
  const messages: Message[] = [];
  const closing: Promise<void>[] = [];
  const h = harness({
    routes: {
      "/api/tables": () => (state.down ? { status: 503, body: { success: false } } : { body: { success: true, data: state.tables } }),
      "/api/events": () => ({ body: { success: true, data: state.events } }),
    },
    signal: stop.signal,
    atStop: (work) => void closing.push(work),
    clock,
    ...options,
    during: async (method) => {
      await options.during?.(method);
      if (method === "sendMessage") {
        const sent = h.last();
        messages.push({ at: clock.time, text: sent.text, silent: sent.disable_notification === true, live: isLive(sent.text) });
      }
    },
    env: { liveUpdates: true, tableAlerts: false, potAlerts: false, weeklyLeaderboard: false, ...options.env },
  });
  await h.clock.advance(0);
  return {
    h,
    state,
    stop,
    messages,
    live: () => messages.filter((m) => m.live),
    deletes: () => h.of("deleteMessage"),
    set: (...next: object[]) => void (state.tables = next),
    down: (value: boolean) => void (state.down = value),
    closing,
    wait: (ms: number) => clock.advance(ms),
    to: (at: number) => clock.advance(at - clock.time),
  };
}

describe("when a live update is sent", () => {
  it("waits until two people have sat at one table for 15 minutes", async () => {
    const r = await room([table(8, people(2))]);
    await r.wait(15 * MIN - 1);
    expect(r.messages).toEqual([]);
    await r.wait(1);
    expect(r.messages).toHaveLength(1);
    const sent = r.h.last();
    expect(sent.chat_id).toBe(GROUP);
    expect(sent.text).toBe(`Table 8 is still going: 2 players, 4 seats open.${NOTE}`);
    expect(sent.parse_mode).toBeUndefined();
    expect(sent.link_preview_options).toEqual({ is_disabled: true });
    expect(buttons(sent)).toEqual([{ text: "Join Table 8", url: `${WEB}/table/8` }]);
    expect(JSON.stringify(r.h.calls)).not.toContain("Secret_");
  });

  // What the live server sends today: no `event`, no `number`.
  it("reads the list of the live server as it is today", async () => {
    const seat = (n: number) => ({ seat: n, username: `Secret_${n}`, country: "US", portrait: null, stack: (20_000n * CHIP).toString(), bot: false });
    const { event: _none, ...plain } = table(1, []);
    const listed = {
      ...plain,
      game: "NLHE",
      handFee: "0",
      houseBots: 0,
      botsMax: 0,
      seats: [seat(0), seat(1)],
      handInPlay: true,
      pot: (1_500n * CHIP).toString(),
      stats: { handsSettled: 57, handsPerHour: 24, avgPotBb: 12.5 },
    };
    const r = await room([listed]);
    await r.wait(15 * MIN);
    expect(r.messages.map((m) => m.text)).toEqual([`Table 1 is still going: 2 players, 4 seats open.\n24 hands in the last hour.${NOTE}`]);
  });

  it.each([
    ["one person and bots", table(8, [...people(1), ...bots(3, 1)])],
    ["one person and a test account of the operator", table(8, [...people(1), { seat: 1, bot: false, staff: true, username: "x" }])],
    ["a full table", table(8, people(6))],
    ["a halted table", table(8, people(3), { status: "halted" })],
    ["a table that takes no new players", table(8, people(3), { event: event(START + 3 * HOUR, { table: 8, closesAtMs: START - MIN }) })],
  ])("is not sent for %s", async (_what, only) => {
    const r = await room([only]);
    await r.wait(2 * HOUR);
    expect(r.messages).toEqual([]);
  });

  it("comes at most every 45 minutes and 8 times in 24 hours", async () => {
    const r = await room([table(8, people(3))]);
    await r.wait(20 * HOUR);
    const at = r.live().map((m) => (m.at - START) / MIN);
    expect(at).toEqual([15, 60, 105, 150, 195, 240, 285, 330]);
  });

  it("does not ring the phones every second time", async () => {
    const r = await room([table(8, people(3))]);
    await r.wait(3 * HOUR);
    expect(r.live().map((m) => m.silent)).toEqual([false, true, false, true]);
  });

  it("keeps one at a time and deletes the last when the game ends", async () => {
    const r = await room([table(8, people(3))]);
    await r.wait(HOUR);
    expect(r.deletes()).toEqual([{ chat_id: GROUP, message_id: 7001 }]);
    r.set(table(8, people(1)));
    await r.wait(MIN);
    expect(r.deletes()).toHaveLength(1);
    await r.wait(2 * MIN);
    expect(r.deletes()).toEqual([{ chat_id: GROUP, message_id: 7001 }, { chat_id: GROUP, message_id: 7002 }]);
  });

  it("does not take a player's moment away for the end of the game", async () => {
    const r = await room([table(8, people(2))]);
    await r.wait(10 * MIN);
    r.set(table(8, people(1)));
    await r.wait(MIN);
    r.set(table(8, people(2)));
    await r.wait(4 * MIN);
    expect(r.messages).toHaveLength(1);
  });

  it("takes the update away once its table is full", async () => {
    const r = await room([table(8, people(3))]);
    await r.wait(20 * MIN);
    r.set(table(8, people(6)));
    await r.wait(MIN);
    expect(r.deletes()).toHaveLength(1);
    await r.wait(2 * HOUR);
    expect(r.messages).toHaveLength(1);
  });

  it("is not sent in the hour before a scheduled game", async () => {
    const r = await room([table(8, people(3)), table(4, [], { event: event(START + 90 * MIN) })]);
    await r.wait(90 * MIN - 1);
    expect(r.live().map((m) => (m.at - START) / MIN)).toEqual([15]);
  });

  it("stays 15 minutes away from a seat alert", async () => {
    const r = await room([table(8, people(2)), table(3)], { env: { tableAlerts: true } });
    await r.wait(10 * MIN);
    r.set(table(8, people(2)), table(3, people(1)));
    await r.wait(20 * MIN);
    expect(r.messages.map((m) => [m.live, Math.round((m.at - START) / MIN)])).toEqual([
      [false, 10],
      [true, 25],
    ]);
  });

  it("makes a seat alert of the next 5 minutes edit instead of send", async () => {
    const r = await room([table(8, people(2))], { env: { tableAlerts: true } });
    await r.wait(17 * MIN);
    r.set(table(8, people(3)));
    await r.wait(MIN);
    expect(r.messages).toHaveLength(1);
    await r.wait(5 * MIN);
    r.set(table(8, people(4)));
    await r.wait(MIN);
    expect(r.messages).toHaveLength(2);
  });

  it("waits its 15 minutes again after a restart", async () => {
    const r = await room([table(8, people(3))], {}, START + 2 * HOUR);
    await r.wait(15 * MIN - 1);
    expect(r.messages).toEqual([]);
  });

  it.each([
    ["the setting is off", { liveUpdates: false }],
    ["there is no group", { groupId: null }],
  ])("is not sent when %s", async (_what, env) => {
    const r = await room([table(8, people(3))], { env });
    await r.wait(HOUR);
    expect(r.messages).toEqual([]);
  });
});

describe("when Telegram fails", () => {
  const no = (code: number, description = "no") => ({ ok: false, error_code: code, description });

  it("does not try a refused send again before 45 minutes, and keeps the update that stands", async () => {
    let fail = false;
    const r = await room([table(8, people(3))], { answer: (method) => (method === "sendMessage" && fail ? no(400) : undefined) });
    await r.wait(20 * MIN);
    fail = true;
    await r.wait(HOUR);
    expect(r.live().map((m) => (m.at - START) / MIN)).toEqual([15, 60]);
    expect(r.deletes()).toEqual([]);
    fail = false;
    await r.wait(25 * MIN);
    expect(r.live().map((m) => (m.at - START) / MIN)).toEqual([15, 60, 105]);
    expect(r.deletes()).toEqual([{ chat_id: GROUP, message_id: 7001 }]);
  });

  it("counts a send that may have arrived and takes the earlier update away", async () => {
    let fail = false;
    const r = await room([table(8, people(3))], { answer: (method) => (method === "sendMessage" && fail ? no(502) : undefined) });
    await r.wait(20 * MIN);
    fail = true;
    await r.wait(20 * HOUR);
    expect(r.live()).toHaveLength(8);
    expect(r.deletes()).toEqual([{ chat_id: GROUP, message_id: 7001 }]);
  });

  it.each([
    ["too many requests", no(429, "Too Many Requests")],
    ["a server error", no(502, "Bad Gateway")],
    ["a missing right", no(400, "Bad Request: not enough rights")],
  ])("tries a delete again after %s", async (_what, answer) => {
    let fail = true;
    const r = await room([table(8, people(3))], { answer: (method) => (method === "deleteMessage" && fail ? answer : undefined) });
    await r.wait(20 * MIN);
    r.set(table(8));
    await r.wait(3 * MIN);
    fail = false;
    const tries = r.deletes().length;
    await r.wait(MIN);
    expect(r.deletes()).toHaveLength(tries + 1);
    expect(r.deletes().at(-1)).toEqual({ chat_id: GROUP, message_id: 7001 });
  });

  it("gives a delete up when the message is gone", async () => {
    const r = await room([table(8, people(3))], { answer: (method) => (method === "deleteMessage" ? no(400, "Bad Request: message to delete not found") : undefined) });
    await r.wait(20 * MIN);
    r.set(table(8));
    await r.wait(10 * MIN);
    expect(r.deletes()).toHaveLength(1);
  });
});

describe("when the list fails or a table goes", () => {
  it("deletes the update once the tables could not be read for 10 minutes", async () => {
    const r = await room([table(8, people(3))]);
    await r.wait(20 * MIN);
    r.down(true);
    await r.wait(9 * MIN);
    expect(r.deletes()).toEqual([]);
    await r.wait(2 * MIN);
    expect(r.deletes()).toEqual([{ chat_id: GROUP, message_id: 7001 }]);
  });

  it("deletes the update of a table that vanishes and waits 15 minutes when it returns", async () => {
    const r = await room([table(8, people(3))]);
    await r.wait(2 * HOUR);
    r.set(table(2));
    await r.wait(MIN);
    expect(r.deletes().at(-1)).toEqual({ chat_id: GROUP, message_id: 7003 });
    await r.wait(40 * MIN);
    r.set(table(8, people(3)));
    await r.wait(15 * MIN - 1);
    expect(r.live()).toHaveLength(3);
    await r.wait(MIN);
    expect(r.live()).toHaveLength(4);
  });

  const quiet = (pots: Pot[] = []) => table(8, people(2), { pots });
  const second = async (gone: (r: Awaited<ReturnType<typeof room>>) => void, back: number) => {
    const r = await room([quiet()]);
    await r.wait(2 * HOUR);
    gone(r);
    await r.wait(back);
    r.down(false);
    r.set(quiet([pot(1, 50_000n)]));
    await r.wait(MIN);
    r.set(quiet([pot(1, 50_000n), pot(2, 9_000n)]));
    await r.wait(30 * MIN);
    return r.live().at(-1)!.text.split("\n")[1];
  };

  it("counts no pot of the first read after an outage, and calls none the biggest for an hour", async () => {
    expect(await second((r) => r.down(true), 5 * MIN)).toBe("A pot of 9,000 chips in the last hour.");
  });

  it("does the same for a table that vanished", async () => {
    expect(await second((r) => r.set(table(2)), MIN)).toBe("A pot of 9,000 chips in the last hour.");
  });

  it("keeps its hour over one missed read", async () => {
    expect(await second((r) => r.down(true), 30_000)).toBe("Biggest pot in the last hour: 50,000 chips.");
  });
});

describe("at a stop", () => {
  it("deletes the standing update, and a new start waits its 15 minutes again", async () => {
    const r = await room([table(8, people(3))]);
    await r.wait(20 * MIN);
    r.stop.abort();
    await Promise.all(r.closing);
    expect(r.deletes()).toEqual([{ chat_id: GROUP, message_id: 7001 }]);
    await r.wait(2 * HOUR);
    expect(r.messages).toHaveLength(1);

    const next = await room([table(8, people(3))], {}, r.h.clock.time);
    await next.wait(15 * MIN - 1);
    expect(next.messages).toEqual([]);
    await next.wait(1);
    expect(next.messages).toHaveLength(1);
    expect(next.deletes()).toEqual([]);
  });

  it("deletes also the update that is just being sent", async () => {
    let stop = (): void => undefined;
    const r = await room([table(8, people(3))], { during: (method) => void (method === "sendMessage" && stop()) });
    stop = () => r.stop.abort();
    await r.wait(20 * MIN);
    await Promise.all(r.closing);
    expect(r.deletes()).toEqual([{ chat_id: GROUP, message_id: 7001 }]);
  });

  it("is not held up for more than 3 seconds by a delete that hangs", async () => {
    const r = await room([table(8, people(3))], { during: (method) => (method === "deleteMessage" ? new Promise<void>(() => undefined) : undefined) });
    await r.wait(20 * MIN);
    r.stop.abort();
    let done = false;
    const all = Promise.all(r.closing).then(() => void (done = true));
    await r.wait(2_999);
    expect(done).toBe(false);
    await r.wait(1);
    await all;
    expect(r.closing).toHaveLength(1);
    expect(r.deletes()).toHaveLength(1);
  });
});

describe("what it says", () => {
  const busy = (extra: Record<string, unknown> = {}, seats = 4) =>
    table(8, people(seats), { stats: { handsSettled: 90, handsPerHour: 38, avgPotBb: 20 }, ...extra });

  it("changes from one update to the next, with hands, the largest pot and how long it has been going", async () => {
    const r = await room([busy()]);
    await r.wait(5 * MIN);
    r.set(busy({ pots: [pot(1, 312_000n)] }));
    await r.wait(3 * HOUR - 5 * MIN);
    // The pot is more than an hour old from the third update on.
    expect(r.live().map((m) => m.text)).toEqual([
      `Table 8 is still going: 4 players, 2 seats open.\n38 hands in the last hour, one of them a pot of 312,000 chips.${NOTE}`,
      `Table 8 has been going for 1 hour: 4 players, 2 seats open.\n38 hands in the last hour.${NOTE}`,
      `4 players are at Table 8 and 2 seats are open.\n38 hands in the last hour.${NOTE}`,
      `Table 8 has been going for 2 hours: 4 players, 2 seats open.\n38 hands in the last hour.${NOTE}`,
    ]);
  });

  it("calls a pot the biggest only once it has watched for a whole hour", async () => {
    const r = await room([busy({}, 1)]);
    await r.wait(HOUR);
    r.set(busy({ pots: [pot(1, 4_000n), pot(2, 312_000n)] }));
    await r.wait(16 * MIN);
    expect(r.messages[0]!.text).toBe(`Table 8 is still going: 4 players, 2 seats open.\n38 hands in the last hour, biggest pot 312,000 chips.${NOTE}`);
  });

  it("gives the pot alone when too few hands were counted", async () => {
    const r = await room([table(8, people(2))]);
    await r.wait(MIN);
    r.set(table(8, people(2), { pots: [pot(1, 9_000n)] }));
    await r.wait(14 * MIN);
    expect(r.messages[0]!.text).toBe(`Table 8 is still going: 2 players, 4 seats open.\nA pot of 9,000 chips in the last hour.${NOTE}`);
  });

  it("says when one seat is left, and when only a bot's seat can be taken", async () => {
    const one = await room([table(8, people(5))]);
    await one.wait(15 * MIN);
    expect(one.messages[0]!.text).toBe(`One seat left at Table 8: 5 players are seated.${NOTE}`);
    const botSeats = await room([table(8, [...people(4), ...bots(2, 4)])]);
    await botSeats.wait(15 * MIN);
    expect(botSeats.messages[0]!.text).toBe(`Table 8 is still going: 4 players, 2 bot seats to take.${NOTE}`);
  });

  it("is about the table with the most people and names a second one", async () => {
    const r = await room([table(2, people(2)), table(8, people(4))]);
    await r.wait(15 * MIN);
    expect(r.messages[0]!.text).toBe(`Table 8 is still going: 4 players, 2 seats open.\nTable 2 is busy too, with 2 players.${NOTE}`);
    expect(buttons(r.h.last())[0]!.text).toBe("Join Table 8");
  });
});

describe("a six-hour evening", () => {
  it("gives the group few messages, apart from each other", async () => {
    const r = await room([table(2), table(4), table(8)], { env: { tableAlerts: true, potAlerts: true, events: true } });
    let hand = 0;
    const pots: Record<number, Pot[]> = { 2: [], 4: [], 8: [] };
    const seated: Record<number, number> = { 2: 0, 4: 0, 8: 0 };
    // Minute, table, people there from then on.
    const moves: [number, number, number][] = [
      [5, 8, 1], [8, 8, 2], [20, 8, 3], [35, 2, 1], [50, 8, 4], [65, 2, 2], [90, 8, 5], [100, 8, 4], [125, 2, 3], [150, 8, 6],
      [175, 8, 4], [200, 2, 0], [210, 8, 3], [240, 4, 2], [300, 8, 1], [320, 4, 3], [345, 4, 0], [350, 8, 0],
    ];
    const scheduled = event(START + 270 * MIN, { createdAtMs: START - 24 * HOUR });
    r.state.events = [scheduled];
    for (let minute = 0; minute <= 360; minute++) {
      for (const [at, id, n] of moves) if (at === minute) seated[id] = n;
      for (const id of [2, 4, 8]) if (seated[id]! >= 2 && minute % 2 === 0) pots[id] = [...pots[id]!, pot(++hand, BigInt(4_000 + ((hand * 7_000) % 36_000)))].slice(-5);
      // Three pots over 100 big blinds in the evening.
      const big = ({ 46: 130_000n, 148: 186_000n, 240: 150_000n } as Record<number, bigint>)[minute];
      if (big !== undefined) pots[8] = [...pots[8]!, pot(++hand, big)].slice(-5);
      r.set(
        ...[2, 4, 8].map((id) =>
          table(id, people(seated[id]!), {
            pots: pots[id]!,
            stats: { handsSettled: 0, handsPerHour: seated[id]! >= 2 ? 30 : null, avgPotBb: null },
            event: id === 4 && minute < 270 ? scheduled : null,
          }),
        ),
      );
      await r.wait(MIN);
    }

    const live = r.live();
    expect(live.length).toBeGreaterThan(2);
    expect(live.length).toBeLessThanOrEqual(8);
    expect(r.messages.filter((m) => m.text.startsWith("Big pot"))).toHaveLength(3);
    for (const [i, m] of r.messages.entries()) {
      for (const before of r.messages.slice(0, i)) {
        const gap = m.at - before.at;
        if (m.live) expect(gap).toBeGreaterThanOrEqual(before.live ? 45 * MIN : 15 * MIN);
        else if (before.live && m.text.startsWith("A player just")) expect(gap).toBeGreaterThanOrEqual(5 * MIN);
      }
    }
    for (const m of live) expect(m.at < START + 210 * MIN || m.at >= START + 270 * MIN).toBe(true);
    // Every live update but the last one standing was deleted, and the last one too: the games are over.
    const gone = new Set(r.deletes().map((d) => d.message_id));
    const ids = r.messages.map((m, i) => (m.live ? 7001 + i : null)).filter((id) => id !== null);
    expect(ids.filter((id) => !gone.has(id))).toEqual([]);

    const gaps = r.messages.slice(1).map((m, i) => Math.round((m.at - r.messages[i]!.at) / MIN));
    console.info(
      `evening: ${r.messages.length} messages, ${live.length} live updates, ${live.filter((m) => m.silent).length} silent\n` +
        r.messages.map((m) => `+${Math.round((m.at - START) / MIN)} ${m.live ? "live " : ""}${m.text.split("\n")[0]}`).join("\n") +
        `\nminutes between: ${gaps.join(", ")}`,
    );
  });
});
