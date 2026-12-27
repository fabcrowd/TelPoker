// The daily recap in the group: every day at 01:00 UTC, numbers only, and never twice.
import { describe, expect, it } from "vitest";
import { buttons, FakeClock, GROUP, harness, WEB, type Options } from "./harness";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const ONE_AM = Date.UTC(2027, 0, 18, 1);
const CHIP = 10n ** 11n;

const RECAP = { hands: 184, players: 7, largestPot: { tableNumber: 3, potWei: (2_400n * CHIP).toString(), bigBlindWei: (10n * CHIP).toString() } };

async function room(start: number, options: Options & { recap?: object } = {}) {
  const clock = new FakeClock();
  clock.time = start;
  const state = { recap: options.recap ?? RECAP, down: false };
  const stop = new AbortController();
  const h = harness({
    routes: { "/api/recap": () => (state.down ? { status: 404, body: { success: false } } : { body: { success: true, data: state.recap } }) },
    signal: stop.signal,
    clock,
    ...options,
    env: { tableAlerts: false, potAlerts: false, weeklyLeaderboard: false, dailyRecap: true, ...options.env },
  });
  await h.clock.advance(0);
  return { h, state, stop, to: (at: number) => clock.advance(at - clock.time) };
}

describe("the daily recap", () => {
  it("is posted at 01:00 UTC with the largest pot, the hands and the players, and one button to the lobby", async () => {
    const r = await room(ONE_AM - DAY_MS / 2);
    await r.to(ONE_AM - 1);
    expect(r.h.fetched).toEqual([]);
    await r.to(ONE_AM);
    expect(r.h.fetched).toEqual(["/api/recap"]);
    const sent = r.h.last();
    expect(sent.chat_id).toBe(GROUP);
    expect(sent.text).toBe("Today at the tables\nLargest pot: 2,400 chips (240 big blinds) at Table 3\nHands played: 184\nPlayers: 7\nTest chips have no value.");
    expect(sent.parse_mode).toBeUndefined();
    expect(sent.link_preview_options).toEqual({ is_disabled: true });
    expect(buttons(sent)).toEqual([{ text: "Play now", url: `${WEB}/` }]);
  });

  it("says one of a thing in the singular", async () => {
    const r = await room(ONE_AM - 1, { recap: { hands: 1, players: 1, largestPot: { tableNumber: 1, potWei: (10n * CHIP).toString(), bigBlindWei: (10n * CHIP).toString() } } });
    await r.to(ONE_AM);
    expect(r.h.last().text).toContain("Largest pot: 10 chips (1 big blind) at Table 1\nHands played: 1\nPlayers: 1\n");
  });

  it("leaves the pot line out when there is no pot to name", async () => {
    const r = await room(ONE_AM - 1, { recap: { hands: 4, players: 2, largestPot: null } });
    await r.to(ONE_AM);
    expect(r.h.last().text).toBe("Today at the tables\nHands played: 4\nPlayers: 2\nTest chips have no value.");
  });

  it("is not posted when no person played", async () => {
    const r = await room(ONE_AM - 1, { recap: { hands: 0, players: 0, largestPot: null } });
    await r.to(ONE_AM + 12 * 60 * MINUTE_MS);
    expect(r.h.calls).toEqual([]);
    expect(r.h.fetched).toHaveLength(1);
  });

  it.each([
    ["before 01:00", ONE_AM - MINUTE_MS, ONE_AM],
    ["at 01:00", ONE_AM, ONE_AM + DAY_MS],
    ["after 01:00", ONE_AM + MINUTE_MS, ONE_AM + DAY_MS],
    ["at a month's end", Date.UTC(2027, 1, 28, 20), Date.UTC(2027, 2, 1, 1)],
    ["at a year's end", Date.UTC(2027, 11, 31, 12), Date.UTC(2028, 0, 1, 1)],
  ])("first comes at the right time after a start %s", async (_what, start, due) => {
    const r = await room(start);
    await r.to(due - 1);
    expect(r.h.sent()).toEqual([]);
    await r.to(due);
    expect(r.h.sent()).toHaveLength(1);
  });

  it("comes once every day", async () => {
    const r = await room(ONE_AM - 1);
    await r.to(ONE_AM + 2 * DAY_MS);
    expect(r.h.sent()).toHaveLength(3);
  });

  it("tries a failed read again every 10 minutes, 6 times", async () => {
    const r = await room(ONE_AM - 1);
    r.state.down = true;
    await r.to(ONE_AM + 12 * 60 * MINUTE_MS);
    expect(r.h.fetched).toHaveLength(7);
    expect(r.h.calls).toEqual([]);
  });

  it("does not repeat a send whose outcome is unknown", async () => {
    const r = await room(ONE_AM - 1, {
      during: (method) => {
        if (method === "sendMessage") throw new Error("socket hang up");
      },
    });
    await r.to(ONE_AM + 12 * 60 * MINUTE_MS);
    expect(r.h.sent()).toHaveLength(1);
  });

  it("stops at shutdown", async () => {
    const r = await room(ONE_AM - 1);
    r.stop.abort();
    await r.to(ONE_AM + 2 * DAY_MS);
    expect(r.h.fetched).toEqual([]);
    expect(r.h.calls).toEqual([]);
  });

  it.each([
    ["the setting is off", { dailyRecap: false }],
    ["there is no group", { groupId: null }],
  ])("does not happen when %s", async (_what, env) => {
    const r = await room(ONE_AM - 1, { env });
    await r.to(ONE_AM + DAY_MS);
    expect(r.h.fetched).toEqual([]);
    expect(r.h.calls).toEqual([]);
  });
});
