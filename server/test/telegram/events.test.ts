// The posts of a scheduled table or tournament (PLAN §3.18): at the right time, once, never late.
import { describe, expect, it } from "vitest";
import type { EventView } from "@telcoinpoker/shared";
import { buttons, FakeClock, GROUP, harness, WEB, type Options } from "./harness";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const CHIP = 10n ** 11n;
/** Friday 2027-01-15, 8:00 PM in New York. */
const STARTS = Date.UTC(2027, 0, 16, 1, 0);
const WEEK_BEFORE = STARTS - 7 * DAY;
const NOTE = "\nTest chips have no value.";

const event = (extra: Partial<EventView> = {}): EventView => ({
  id: 1,
  table: 3,
  kind: "open",
  name: "Friday game",
  startsAtMs: STARTS,
  closesAtMs: STARTS - 60 * MIN,
  createdAtMs: WEEK_BEFORE,
  startedAtMs: null,
  finishedAtMs: null,
  calledOffAtMs: null,
  callOffReason: null,
  levelMinutes: null,
  minPlayers: null,
  winner: null,
  results: [],
  ...extra,
});
const cup = (extra: Partial<EventView> = {}): EventView => event({ id: 2, table: 9, kind: "tournament", name: "Friday cup", levelMinutes: 8, minPlayers: 3, ...extra });

type Seat = { seat: number; bot: boolean; staff?: boolean };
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
  ...extra,
});

/** The list as `GET /api/events` gives it: an opening drops out at its time, a tournament too until its first hand. */
const listed = (events: EventView[], now: number): EventView[] =>
  events.filter((e) =>
    e.finishedAtMs !== null || e.calledOffAtMs !== null
      ? (e.finishedAtMs ?? e.calledOffAtMs)! > now - DAY
      : e.startedAtMs !== null || e.startsAtMs > now,
  );

async function room(start: number, events: EventView[], options: Options = {}) {
  const clock = new FakeClock();
  clock.time = start;
  const state = { events, tables: [table(3), table(4), table(9)] as object[], down: false };
  const stop = new AbortController();
  const posts: { at: number; text: string }[] = [];
  const h = harness({
    routes: {
      "/api/tables": () => ({ body: { success: true, data: state.tables } }),
      "/api/events": () => (state.down ? { status: 503, body: { success: false } } : { body: { success: true, data: listed(state.events, clock.time) } }),
    },
    signal: stop.signal,
    clock,
    ...options,
    during: async (method) => {
      await options.during?.(method);
      if (method === "sendMessage") posts.push({ at: clock.time, text: h.last().text });
    },
    env: { events: true, tableAlerts: false, potAlerts: false, weeklyLeaderboard: false, ...options.env },
  });
  await h.clock.advance(0);
  return {
    h,
    state,
    stop,
    posts,
    texts: () => posts.map((p) => p.text),
    to: (at: number) => clock.advance(at - clock.time),
  };
}

const HOUR_POST = `Table 3 opens in 1 hour, at 8:00 PM ET (01:00 UTC). Friday game. Blinds 500 / 1,000.${NOTE}`;
const TEN_POST = `Table 3 opens in 10 minutes.${NOTE}`;
const OPEN_POST = `Table 3 is open. Friday game. Take a seat.${NOTE}`;

describe("a table that opens at a set time", () => {
  it("is posted one hour before, ten minutes before and at the opening, each with a button to the table", async () => {
    const r = await room(STARTS - 2 * 60 * MIN, [event()]);
    await r.to(STARTS - 60 * MIN - 1);
    expect(r.posts).toEqual([]);
    await r.to(STARTS + 60 * MIN);
    expect(r.posts).toEqual([
      { at: STARTS - 60 * MIN, text: HOUR_POST },
      { at: STARTS - 10 * MIN, text: TEN_POST },
      { at: STARTS, text: OPEN_POST },
    ]);
    for (const sent of r.h.sent()) {
      expect(sent.chat_id).toBe(GROUP);
      expect(sent.parse_mode).toBeUndefined();
      expect(sent.link_preview_options).toEqual({ is_disabled: true });
      expect(buttons(sent)).toHaveLength(1);
      expect(buttons(sent)[0]!.url).toBe(`${WEB}/table/3`);
    }
    expect(r.h.sent().map((s) => buttons(s)[0]!.text)).toEqual(["See Table 3", "See Table 3", "Join Table 3"]);
  });

  it("gives the time in Eastern time in summer too", async () => {
    const summer = Date.UTC(2027, 6, 17, 0, 0);
    const r = await room(summer - 61 * MIN, [event({ startsAtMs: summer, closesAtMs: summer - 60 * MIN })]);
    await r.to(summer - 60 * MIN);
    expect(r.texts()[0]).toContain("at 8:00 PM ET (00:00 UTC)");
  });

  it.each([
    ["the hour post", STARTS - 60 * MIN, HOUR_POST.replace("1 hour", "58 minutes")],
    ["the ten-minute post", STARTS - 10 * MIN, TEN_POST.replace("10 minutes", "8 minutes")],
    ["the opening", STARTS, OPEN_POST],
  ])("catches %s up after a restart inside three minutes and skips it later", async (_what, moment, text) => {
    // The server writes an opening as finished at its time, and then keeps listing it.
    const written = event(moment === STARTS ? { finishedAtMs: STARTS } : {});
    const late = await room(moment + 2 * MIN, [written]);
    expect(late.texts()).toEqual([text]);
    const tooLate = await room(moment + 3 * MIN + 1, [written]);
    await tooLate.to(moment + 4 * MIN);
    expect(tooLate.posts).toEqual([]);
  });

  it("planned 45 minutes ahead gets one post at once with the true minutes, then the others", async () => {
    const r = await room(STARTS - 46 * MIN, []);
    r.state.events = [event({ createdAtMs: STARTS - 45 * MIN })];
    await r.to(STARTS + MIN);
    expect(r.texts()).toEqual([HOUR_POST.replace("1 hour", "45 minutes"), TEN_POST, OPEN_POST]);
    expect(r.posts[0]!.at).toBeLessThanOrEqual(STARTS - 44 * MIN);
  });

  it.each([
    [12, [TEN_POST, OPEN_POST]],
    [3, [OPEN_POST]],
  ])("planned %i minutes ahead sends no two posts within five minutes: the later one wins", async (ahead, expected) => {
    const r = await room(STARTS - ahead * MIN, [event({ createdAtMs: STARTS - ahead * MIN })]);
    await r.to(STARTS + MIN);
    expect(r.texts()).toEqual(expected);
  });

  it("that moved after a post says the new time and counts down anew", async () => {
    const r = await room(STARTS - 61 * MIN, [event()]);
    await r.to(STARTS - 30 * MIN);
    const next = STARTS + DAY;
    r.state.events = [event({ startsAtMs: next, closesAtMs: next - 60 * MIN })];
    await r.to(next + MIN);
    expect(r.texts()).toEqual([
      HOUR_POST,
      `Table 3 has a new time. It opens Saturday, January 16, at 8:00 PM ET (01:00 UTC). Friday game.${NOTE}`,
      HOUR_POST,
      TEN_POST,
      OPEN_POST,
    ]);
  });

  it("that moved before any post says nothing until its countdown", async () => {
    const r = await room(STARTS - 3 * 60 * MIN, [event()]);
    r.state.events = [event({ startsAtMs: STARTS + DAY, closesAtMs: STARTS + DAY - 60 * MIN })];
    await r.to(STARTS);
    expect(r.posts).toEqual([]);
  });

  it("that is called off after a post says so once, and nothing more", async () => {
    const r = await room(STARTS - 61 * MIN, [event()]);
    await r.to(STARTS - 30 * MIN);
    r.state.events = [event({ calledOffAtMs: STARTS - 30 * MIN, callOffReason: "Host is away." })];
    await r.to(STARTS + 60 * MIN);
    expect(r.texts()).toEqual([HOUR_POST, `Table 3 will not open at 8:00 PM ET (01:00 UTC). Friday game is called off.${NOTE}`]);
  });

  it("that is called off while the bot restarts is still posted when a post had gone out before", async () => {
    const off = event({ calledOffAtMs: STARTS - 30 * MIN });
    const r = await room(STARTS - 29 * MIN, [off]);
    expect(r.texts()).toEqual([expect.stringContaining("is called off")]);
  });

  it.each([
    ["planned for later", event({ calledOffAtMs: STARTS - 2 * 60 * MIN })],
    ["planned a few seconds before", event({ createdAtMs: STARTS - 30 * MIN, calledOffAtMs: STARTS - 30 * MIN + 10_000 })],
  ])("that is called off before any post says nothing: %s", async (_what, off) => {
    const r = await room(off.calledOffAtMs! + 1_000, [off]);
    await r.to(STARTS + MIN);
    expect(r.posts).toEqual([]);
  });

  it("at the same hour as another gets its own posts", async () => {
    const r = await room(STARTS - 61 * MIN, [event(), event({ id: 5, table: 4, name: "Second game" })]);
    await r.to(STARTS);
    expect(r.posts).toHaveLength(6);
    expect(r.texts().filter((t) => t.startsWith("Table 4"))).toHaveLength(3);
  });

  it("repeats a name as it is, in plain text, so that it can carry no markup", async () => {
    const r = await room(STARTS - 61 * MIN, [event({ name: "<b>A & B</b>" })]);
    await r.to(STARTS - 60 * MIN);
    expect(r.texts()[0]).toContain("<b>A & B</b>.");
    expect(r.h.last().parse_mode).toBeUndefined();
  });

  it("is posted late by no more than three minutes when the list cannot be read", async () => {
    const r = await room(STARTS - 61 * MIN, [event()]);
    r.state.down = true;
    await r.to(STARTS - 58 * MIN);
    r.state.down = false;
    await r.to(STARTS - 57 * MIN);
    expect(r.texts()).toHaveLength(1);
    r.state.down = true;
    await r.to(STARTS - 6 * MIN);
    r.state.down = false;
    await r.to(STARTS - MIN);
    expect(r.texts()).toHaveLength(1);
    expect(r.h.lines.filter((l) => l.includes("the events could not be read"))).toHaveLength(2);
  });

  it("tries a refused post again inside its three minutes", async () => {
    let refusals = 2;
    const r = await room(STARTS - 61 * MIN, [event()], {
      answer: (method) =>
        method === "sendMessage" && refusals-- > 0 ? { ok: false, error_code: 429, description: "Too Many Requests" } : undefined,
    });
    await r.to(STARTS - 50 * MIN);
    expect(r.h.sent()).toHaveLength(3);
  });

  it("does not repeat a post whose outcome is unknown", async () => {
    const r = await room(STARTS - 61 * MIN, [event()], {
      during: (method) => {
        if (method === "sendMessage") throw new Error("socket hang up");
      },
    });
    await r.to(STARTS - 50 * MIN);
    expect(r.h.of("sendMessage")).toHaveLength(1);
  });

  it.each([
    ["the setting is off", { events: false }],
    ["there is no group", { groupId: null }],
  ])("is not posted when %s", async (_what, env) => {
    const r = await room(STARTS - 61 * MIN, [event()], { env });
    await r.to(STARTS + MIN);
    expect(r.posts).toEqual([]);
    expect(r.h.fetched).not.toContain("/api/events");
  });
});

const CUP_HOUR = `A tournament at Table 9 starts in 1 hour, at 8:00 PM ET (01:00 UTC). Friday cup. Everyone starts with 10,000 chips, blinds double every 8 minutes, last one standing keeps the chips on the table.${NOTE}`;
const CUP_TEN = `Table 9: the tournament starts in 10 minutes. Seats are open now, 6 in all.${NOTE}`;
const seated = (n: number): Seat[] => Array.from({ length: n }, (_, seat) => ({ seat, bot: false }));
const result = (place: number, username: string) => ({ place, username, reason: place === 1 ? ("won" as const) : ("out_of_chips" as const), chips: "0", atMs: STARTS + place });

describe("a tournament", () => {
  it("is posted before the start, when it really started, and with the winner and the places", async () => {
    const r = await room(STARTS - 61 * MIN, [cup()]);
    await r.to(STARTS - 5 * MIN);
    r.state.tables = [table(9, seated(4))];
    await r.to(STARTS + 2 * MIN);
    expect(r.texts()).toEqual([CUP_HOUR, CUP_TEN]);
    r.state.events = [cup({ startedAtMs: STARTS + 2 * MIN })];
    await r.to(STARTS + 40 * MIN);
    r.state.events = [cup({ startedAtMs: STARTS + 2 * MIN, finishedAtMs: STARTS + 40 * MIN, winner: "Mia", results: [result(1, "Mia"), result(2, "Bo"), result(3, "<i>")] })];
    await r.to(STARTS + 60 * MIN);
    expect(r.texts().slice(2)).toEqual([
      `Table 9: the tournament has started with 4 players. Friday cup.${NOTE}`,
      `Table 9: the tournament is over. Friday cup.\nWinner: Mia\n2. Bo\n3. <i>${NOTE}`,
    ]);
    expect(r.h.sent().every((s) => buttons(s)[0]!.url === `${WEB}/table/9`)).toBe(true);
  });

  it("that too few came to is posted as called off", async () => {
    const r = await room(STARTS - 61 * MIN, [cup()]);
    await r.to(STARTS + 30 * MIN);
    expect(r.texts()).toEqual([CUP_HOUR, CUP_TEN, `Table 9: the tournament is called off, because too few players came. Friday cup.${NOTE}`]);
  });

  it("that the operator calls off says no reason of its own", async () => {
    const r = await room(STARTS - 61 * MIN, [cup()]);
    await r.to(STARTS - 30 * MIN);
    r.state.events = [cup({ calledOffAtMs: STARTS - 30 * MIN })];
    await r.to(STARTS + 30 * MIN);
    expect(r.texts()).toEqual([CUP_HOUR, `Table 9: the tournament is called off. Friday cup.${NOTE}`]);
  });

  it("planned 8 minutes ahead says at once that seats are open", async () => {
    const r = await room(STARTS - 8 * MIN, [cup({ createdAtMs: STARTS - 8 * MIN })]);
    expect(r.texts()).toEqual([CUP_TEN.replace("10 minutes", "8 minutes")]);
  });

  it("that started while the bot restarted is posted inside three minutes only", async () => {
    const running = cup({ startedAtMs: STARTS });
    const r = await room(STARTS + 2 * MIN, [running]);
    expect(r.texts()).toEqual([`Table 9: the tournament has started. Friday cup.${NOTE}`]);
    const late = await room(STARTS + 4 * MIN, [running]);
    expect(late.posts).toEqual([]);
  });
});

describe("the seat alerts around an event", () => {
  it("are held for that table from one hour before until ten minutes after the opening", async () => {
    const r = await room(STARTS - 61 * MIN, [event()], { env: { tableAlerts: true } });
    const alerts = () => r.texts().filter((t) => t.startsWith("A player just"));
    const sit = async (at: number, id: number) => {
      await r.to(at);
      r.state.tables = [table(3), table(4)];
      await r.to(at + 20_000);
      r.state.tables = [table(3, id === 3 ? seated(1) : []), table(4, id === 4 ? seated(1) : [])];
      await r.to(at + 40_000);
    };
    await sit(STARTS - 59 * MIN, 3);
    await sit(STARTS + 8 * MIN, 3);
    expect(alerts()).toEqual([]);
    await sit(STARTS - 40 * MIN + DAY, 4);
    await sit(STARTS + 11 * MIN + DAY, 3);
    expect(alerts()).toHaveLength(2);
  });

  it("does not count a seat of the operator's own test accounts", async () => {
    const r = await room(WEEK_BEFORE, [], { env: { tableAlerts: true } });
    r.state.tables = [table(3, [{ seat: 0, bot: false, staff: true }])];
    await r.to(WEEK_BEFORE + MIN);
    expect(r.posts).toEqual([]);
    r.state.tables = [table(3, [{ seat: 0, bot: false, staff: true }, { seat: 1, bot: false }])];
    await r.to(WEEK_BEFORE + 2 * MIN);
    expect(r.texts()).toEqual([`A player just sat down at Table 3. 4 seats are open.${NOTE}`]);
  });
});
