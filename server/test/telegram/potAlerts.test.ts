// The alert in the group after a large pot: rare, never twice for one hand, and no name of a player.
import { describe, expect, it } from "vitest";
import { buttons, GROUP, harness, WEB, type Options } from "./harness";

const POLL_MS = 20_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** One chip on Adiri. */
const CHIP = 10n ** 11n;
const BB = 10n * CHIP;

type Pot = { hand: string; pot: string; players: number };
type Seat = { seat: number; bot: boolean; username: string };
const person = (seat: number): Seat => ({ seat, bot: false, username: `Secret_${seat}` });

/** A pot of this many hundredths of a big blind. */
const pot = (hand: string, centiBb = 24_000n, players = 2): Pot => ({ hand, pot: ((centiBb * BB) / 100n).toString(), players });

const table = (pots: Pot[] | null = [], extra: Record<string, unknown> = {}) => ({
  id: 3, name: "Table 3", smallBlind: (BB / 2n).toString(), bigBlind: BB.toString(), minBuyIn: "3", maxBuyIn: "4", maxSeats: 6, seats: [] as Seat[], status: "running", claims: [], held: [], ...(pots === null ? {} : { pots }), ...extra,
});

const TEXT = "Big pot at Table 3: 2,400 chips (240 big blinds).\nTest chips have no value.";

async function room(first: object[] = [table()], options: Options = {}) {
  let tables = first;
  let down = false;
  const stop = new AbortController();
  const h = harness({
    routes: { "/api/tables": () => (down ? { status: 503, body: { success: false } } : { body: { success: true, data: tables } }) },
    signal: stop.signal,
    ...options,
    env: { tableAlerts: false, weeklyLeaderboard: false, ...options.env },
  });
  await h.clock.advance(0);
  return {
    h,
    stop,
    async now(...next: object[]) {
      tables = next;
      await h.clock.advance(POLL_MS);
    },
    down: (value: boolean) => void (down = value),
    wait: (ms: number) => h.clock.advance(ms),
  };
}

describe("a large pot", () => {
  it("is announced to the group, with no name and a button to the table", async () => {
    const r = await room();
    await r.now(table([pot("1")], { seats: [person(0)] }));
    expect(r.h.sent()).toHaveLength(1);
    const sent = r.h.last();
    expect(sent.chat_id).toBe(GROUP);
    expect(sent.text).toBe(TEXT);
    expect(sent.parse_mode).toBeUndefined();
    expect(sent.link_preview_options).toEqual({ is_disabled: true });
    expect(buttons(sent)).toEqual([{ text: "Join Table 3", url: `${WEB}/table/3` }]);
    expect(JSON.stringify(r.h.calls)).not.toContain("Secret_");
  });

  it.each([
    ["99.99 big blinds", 9_999n, 0],
    ["100 big blinds", 10_000n, 1],
  ])("counts from 100 big blinds: %s", async (_what, centiBb, sends) => {
    const r = await room();
    await r.now(table([pot("1", centiBb)]));
    expect(r.h.sent()).toHaveLength(sends);
  });

  it("is not announced when only bots played it", async () => {
    const r = await room();
    await r.now(table([pot("1", 24_000n, 0)]));
    expect(r.h.calls).toEqual([]);
  });

  it.each([
    ["the table is full", { seats: [0, 1, 2, 3, 4, 5].map(person) }],
    ["the table has halted", { status: "halted" }],
  ])("gets a Watch button when %s", async (_what, extra) => {
    const r = await room();
    await r.now(table([pot("1")], extra));
    expect(buttons(r.h.last())).toEqual([{ text: "Watch Table 3", url: `${WEB}/table/3` }]);
  });

  it("says nothing of what is there at the first read", async () => {
    const r = await room([table([pot("1"), pot("2")])]);
    await r.wait(5 * MINUTE_MS);
    expect(r.h.calls).toEqual([]);
  });

  it("is announced once, however long it stays listed and across failed reads", async () => {
    const r = await room();
    await r.now(table([pot("1")]));
    await r.wait(2 * HOUR_MS);
    r.down(true);
    await r.wait(3 * POLL_MS);
    r.down(false);
    await r.wait(3 * POLL_MS);
    expect(r.h.sent()).toHaveLength(1);
  });

  it("is only noted for a table that was not listed at the read before", async () => {
    const r = await room();
    await r.now();
    await r.now(table([pot("1")]));
    await r.wait(3 * POLL_MS);
    expect(r.h.calls).toEqual([]);
    await r.now(table([pot("1"), pot("2")]));
    expect(r.h.sent()).toHaveLength(1);
  });

  it("is announced after a server restart, though the hand number is lower", async () => {
    const r = await room([table([pot("900", 500n)])]);
    await r.now(table([]));
    await r.now(table([pot("1")]));
    expect(r.h.sent()).toHaveLength(1);
  });

  it("does nothing with a server that lists no pots, and takes the next list as the start", async () => {
    const r = await room([table(null)]);
    await r.now(table([pot("1")]));
    expect(r.h.calls).toEqual([]);
  });

  it("is only the largest in big blinds when several come at once", async () => {
    const other = (pots: Pot[]) => table(pots, { id: 4, name: "Table 4", bigBlind: (BB * 10n).toString() });
    const r = await room([table(), other([])]);
    // 2,400 chips at table 3 are 240 big blinds; 15,000 chips at table 4 are 150.
    await r.now(table([pot("1", 11_000n), pot("2")]), other([{ hand: "3", pot: (15_000n * CHIP).toString(), players: 2 }]));
    await r.wait(2 * HOUR_MS);
    expect(r.h.sent().map((s) => s.text)).toEqual([TEXT]);
  });

  it("is sent at most once an hour, and a pot over the cap is dropped", async () => {
    const r = await room();
    await r.now(table([pot("1")]));
    await r.wait(59 * MINUTE_MS);
    await r.now(table([pot("1"), pot("2")]));
    await r.wait(2 * MINUTE_MS);
    expect(r.h.sent()).toHaveLength(1);
    await r.now(table([pot("2"), pot("3")]));
    expect(r.h.sent()).toHaveLength(2);
  });

  it("is sent at most 4 times in 24 hours", async () => {
    const r = await room();
    for (let i = 1; i <= 6; i++) {
      await r.now(table([pot(String(i))]));
      await r.wait(HOUR_MS);
    }
    expect(r.h.sent()).toHaveLength(4);
    await r.wait(19 * HOUR_MS);
    await r.now(table([pot("7")]));
    expect(r.h.sent()).toHaveLength(5);
  });

  it("is dropped when the send fails, and the failure uses up no cap", async () => {
    let fail = true;
    const r = await room([table()], { answer: (method) => (method === "sendMessage" && fail ? { ok: false, error_code: 429, description: "Too Many Requests" } : undefined) });
    await r.now(table([pot("1")]));
    fail = false;
    await r.wait(3 * POLL_MS);
    expect(r.h.sent()).toHaveLength(1);
    expect(r.h.lines).toHaveLength(1);
    await r.now(table([pot("1"), pot("2")]));
    expect(r.h.sent()).toHaveLength(2);
  });

  const lost: [string, Options][] = [
    [
      "the network fails",
      {
        during: (method) => {
          if (method === "sendMessage") throw new Error("socket hang up");
        },
      },
    ],
    ["Telegram answers a server error", { answer: () => ({ ok: false, error_code: 502, description: "Bad Gateway" }) }],
  ];

  it.each(lost)("counts a send that may have arrived: %s", async (_what, options) => {
    const r = await room([table()], options);
    await r.now(table([pot("1")]));
    await r.now(table([pot("1"), pot("2")]));
    expect(r.h.sent()).toHaveLength(1);
  });

  it.each([400, 429])("does not count a send that Telegram refused with %i", async (code) => {
    const r = await room([table()], { answer: () => ({ ok: false, error_code: code, description: "no" }) });
    await r.now(table([pot("1")]));
    await r.now(table([pot("1"), pot("2")]));
    expect(r.h.sent()).toHaveLength(2);
  });

  it("stops at shutdown", async () => {
    const r = await room();
    r.stop.abort();
    await r.now(table([pot("1")]));
    expect(r.h.calls).toEqual([]);
  });
});

describe("the two kinds of table post", () => {
  const next = table([pot("1")], { seats: [person(0)] });

  it.each([
    ["both", true, true, ["A player just sat down at Table 3", "Big pot at Table 3"]],
    ["seats only", true, false, ["A player just sat down at Table 3"]],
    ["pots only", false, true, ["Big pot at Table 3"]],
    ["neither", false, false, []],
  ])("are switched apart: %s", async (_what, tableAlerts, potAlerts, starts) => {
    const r = await room([table()], { env: { tableAlerts, potAlerts } });
    await r.now(next);
    expect(r.h.sent().map((s) => String(s.text).split(/[.:]/)[0])).toEqual(starts);
    // One read of the tables for both.
    expect(r.h.fetched).toHaveLength(starts.length === 0 ? 0 : 2);
  });

  it("are not posted without a group", async () => {
    const r = await room([table()], { env: { groupId: null } });
    await r.now(next);
    expect(r.h.fetched).toEqual([]);
  });
});
