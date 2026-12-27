// The weekly leaderboard in the group: every Monday 18:00 UTC, people only, and never twice.
import { describe, expect, it } from "vitest";
import { buttons, FakeClock, GROUP, harness, WEB, type Options } from "./harness";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const WEEK_MS = 7 * DAY_MS;
/** A Monday. */
const MONDAY = Date.UTC(2027, 0, 18, 18);
const CHIP = 10n ** 11n;

const row = (username: string, netChips: bigint, bot = false, hands = 10) => ({ rank: 0, username, hands, netWei: (netChips * CHIP).toString(), bot });
const ROWS = [row("Robo", 9000n, true), row("ada", 1200n, false, 34), row("bo", 5n), row("Robo_2", 1n, true), row("cy", 0n), row("di", -10n), row("ed", -1500n), row("fay", -2000n)];

async function room(start: number, options: Options & { rows?: object[] } = {}) {
  const clock = new FakeClock();
  clock.time = start;
  const state = { rows: options.rows ?? ROWS, down: false };
  const stop = new AbortController();
  const h = harness({
    routes: { "/api/leaderboard": () => (state.down ? { status: 503, body: { success: false } } : { body: { success: true, data: state.rows } }) },
    signal: stop.signal,
    clock,
    ...options,
    env: { tableAlerts: false, potAlerts: false, ...options.env },
  });
  await h.clock.advance(0);
  return { h, state, stop, to: (at: number) => clock.advance(at - clock.time) };
}

describe("the weekly leaderboard", () => {
  it("is posted on Monday at 18:00 UTC with the first five people, house bots left out", async () => {
    const r = await room(MONDAY - DAY_MS);
    await r.to(MONDAY - 1);
    expect(r.h.calls).toEqual([]);
    expect(r.h.fetched).toEqual([]);
    await r.to(MONDAY);
    expect(r.h.fetched).toEqual(["/api/leaderboard?metric=net&period=7d&limit=100"]);
    expect(r.h.sent()).toHaveLength(1);
    const sent = r.h.last();
    expect(sent.chat_id).toBe(GROUP);
    expect(sent.text).toBe("Top players of the last 7 days\n1. ada: +1,200 chips, 34 hands\n2. bo: +5 chips, 10 hands\nTest chips have no value.");
    expect(sent.parse_mode).toBeUndefined();
    expect(sent.link_preview_options).toEqual({ is_disabled: true });
    expect(buttons(sent)).toEqual([{ text: "Leaderboard", url: `${WEB}/leaderboard` }]);
  });

  it.each([
    ["on Monday before 18:00", MONDAY - MINUTE_MS, MONDAY],
    ["on Monday at 18:00", MONDAY, MONDAY + WEEK_MS],
    ["on Monday after 18:00", MONDAY + MINUTE_MS, MONDAY + WEEK_MS],
    ["on a Sunday at a month's end", Date.UTC(2027, 1, 28, 20), Date.UTC(2027, 2, 1, 18)],
    ["on a Tuesday at a year's end", Date.UTC(2027, 11, 28, 12), Date.UTC(2028, 0, 3, 18)],
  ])("first comes at the right time after a start %s", async (_what, start, due) => {
    const r = await room(start);
    await r.to(due - 1);
    expect(r.h.sent()).toEqual([]);
    await r.to(due);
    expect(r.h.sent()).toHaveLength(1);
  });

  it("comes once every week", async () => {
    const r = await room(MONDAY - DAY_MS);
    await r.to(MONDAY + 2 * WEEK_MS);
    expect(r.h.sent()).toHaveLength(3);
  });

  it("is not posted with fewer than three people, and not tried again that week", async () => {
    const r = await room(MONDAY - DAY_MS, { rows: [row("Robo", 9n, true), row("ada", 2n), row("bo", 1n)] });
    await r.to(MONDAY + DAY_MS);
    expect(r.h.sent()).toEqual([]);
    expect(r.h.fetched).toHaveLength(1);
  });

  it("is not posted when nobody is above 0 chips", async () => {
    const r = await room(MONDAY - DAY_MS, { rows: [row("Robo", 9n, true), row("ada", 0n), row("bo", 0n), row("cy", -1n)] });
    await r.to(MONDAY + DAY_MS);
    expect(r.h.sent()).toEqual([]);
    expect(r.h.fetched).toHaveLength(1);
  });

  it("lists the first five of those above 0 chips", async () => {
    const r = await room(MONDAY - 1, { rows: ["a", "b", "c", "d", "e", "f"].map((n, i) => row(n, BigInt(6 - i))) });
    await r.to(MONDAY);
    expect(r.h.last().text).toContain("5. e: +2 chips");
    expect(r.h.last().text).not.toContain("6. f");
  });

  it("carries a name as it is, as plain text", async () => {
    const odd = "<b>&amp;*_[x](y)";
    const r = await room(MONDAY - 1, { rows: [row(odd, 3n), row("bo", 2n), row("cy", 1n)] });
    await r.to(MONDAY);
    expect(r.h.last().text).toContain(`1. ${odd}: +3 chips`);
    expect(r.h.last().parse_mode).toBeUndefined();
  });

  it("tries a failed read again every 10 minutes", async () => {
    const r = await room(MONDAY - 1);
    r.state.down = true;
    await r.to(MONDAY);
    r.state.down = false;
    await r.to(MONDAY + 10 * MINUTE_MS - 1);
    expect(r.h.sent()).toEqual([]);
    await r.to(MONDAY + 10 * MINUTE_MS);
    expect(r.h.sent()).toHaveLength(1);
    await r.to(MONDAY + DAY_MS);
    expect(r.h.sent()).toHaveLength(1);
  });

  it("gives up after 6 more tries and waits for the next week", async () => {
    const r = await room(MONDAY - 1, { answer: (method) => (method === "sendMessage" ? { ok: false, error_code: 429, description: "Too Many Requests" } : undefined) });
    await r.to(MONDAY + DAY_MS);
    expect(r.h.sent()).toHaveLength(7);
    await r.to(MONDAY + WEEK_MS);
    expect(r.h.sent()).toHaveLength(8);
  });

  it.each<[string, Options]>([
    [
      "the network fails",
      {
        during: (method) => {
          if (method === "sendMessage") throw new Error("socket hang up");
        },
      },
    ],
    ["Telegram answers a server error", { answer: () => ({ ok: false, error_code: 502, description: "Bad Gateway" }) }],
  ])("does not repeat a send whose outcome is unknown: %s", async (_what, options) => {
    const r = await room(MONDAY - 1, options);
    await r.to(MONDAY + DAY_MS);
    expect(r.h.sent()).toHaveLength(1);
    expect(r.h.lines).toHaveLength(1);
  });

  it.each([
    ["before the post", MONDAY - 1],
    ["between two tries", MONDAY],
  ])("stops at shutdown %s", async (_what, at) => {
    const r = await room(MONDAY - DAY_MS);
    r.state.down = true;
    await r.to(at);
    r.stop.abort();
    const reads = r.h.fetched.length;
    r.state.down = false;
    await r.to(MONDAY + 2 * WEEK_MS);
    expect(r.h.fetched).toHaveLength(reads);
    expect(r.h.calls).toEqual([]);
  });

  it.each([
    ["the setting is off", { weeklyLeaderboard: false }],
    ["there is no group", { groupId: null }],
  ])("does not happen when %s", async (_what, env) => {
    const r = await room(MONDAY - 1, { env });
    await r.to(MONDAY + DAY_MS);
    expect(r.h.fetched).toEqual([]);
    expect(r.h.calls).toEqual([]);
  });
});
