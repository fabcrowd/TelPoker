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

  it("is sent at most 3 times an hour, and a pot over the cap is dropped", async () => {
    const r = await room();
    for (let i = 1; i <= 4; i++) {
      await r.now(table([pot(String(i))]));
      await r.wait(11 * MINUTE_MS);
    }
    await r.wait(HOUR_MS);
    expect(r.h.sent()).toHaveLength(3);
    await r.now(table([pot("5")]));
    expect(r.h.sent()).toHaveLength(4);
  });

  it("is sent at most 10 times in 24 hours", async () => {
    const r = await room();
    for (let i = 1; i <= 14; i++) {
      await r.now(table([pot(String(i))]));
      await r.wait(HOUR_MS);
    }
    expect(r.h.sent()).toHaveLength(10);
    await r.wait(11 * HOUR_MS);
    await r.now(table([pot("15")]));
    expect(r.h.sent()).toHaveLength(11);
  });

  const slow = (seconds: number) => ({ ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: seconds } });

  it("waits out retry_after and sends the pot then", async () => {
    let fail = true;
    const r = await room([table()], { answer: (method) => (method === "sendMessage" && fail ? slow(60) : undefined) });
    await r.now(table([pot("1")]));
    fail = false;
    await r.wait(2 * POLL_MS);
    expect(r.h.sent()).toHaveLength(1);
    await r.wait(POLL_MS);
    expect(r.h.sent().map((s) => s.text)).toEqual([TEXT, TEXT]);
    await r.wait(HOUR_MS);
    expect(r.h.sent()).toHaveLength(2);
  });

  it("gives up a pot that Telegram keeps holding back for 10 minutes", async () => {
    const r = await room([table()], { answer: (method) => (method === "sendMessage" ? slow(300) : undefined) });
    await r.now(table([pot("1")]));
    await r.wait(HOUR_MS);
    expect(r.h.sent()).toHaveLength(3);
  });

  it("is dropped when the send fails, and the failure uses up no cap", async () => {
    let fail = true;
    const r = await room([table()], { answer: (method) => (method === "sendMessage" && fail ? { ok: false, error_code: 400, description: "no" } : undefined) });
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

describe("the pace of large pots", () => {
  /** A room that notes when each post went out, in whole minutes after its first read. */
  async function timed(first: object[] = [table()]) {
    const at: number[] = [];
    let start = 0;
    let now = (): number => 0;
    const r = await room(first, { during: (method) => void (method === "sendMessage" && at.push(Math.floor((now() - start) / MINUTE_MS))) });
    now = r.h.clock.now;
    start = now();
    const to = (minute: number) => r.wait(start + minute * MINUTE_MS - now());
    /** The hand settles at this minute. */
    const settles = async (minute: number, ...hands: Pot[]) => {
      await to(minute);
      await r.now(table(hands));
    };
    return { ...r, at, to, settles, sizes: () => r.h.sent().map((s) => /\((\d+) big/.exec(String(s.text))?.[1]) };
  }

  it("posts both of the two pots of the live evening: 130 big blinds at 02:22 and 186 at 03:06", async () => {
    const r = await timed();
    await r.settles(22, pot("1", 13_000n));
    await r.settles(66, pot("1", 13_000n), pot("2", 18_600n));
    expect(r.sizes()).toEqual(["130", "186"]);
    expect(r.at).toEqual([22, 66]);
  });

  it("gives 3 posts for ten equal pots in an hour", async () => {
    const r = await timed();
    for (let i = 0; i < 10; i++) await r.settles(i * 6, pot(String(i)));
    await r.to(59);
    expect(r.at).toEqual([0, 10, 20]);
  });

  it("posts every one of ten pots that each beat all before", async () => {
    const r = await timed();
    for (let i = 0; i < 10; i++) await r.settles(i * 6, pot(String(i), BigInt(11_000 + i * 1_000)));
    expect(r.at).toHaveLength(10);
  });

  it("lets a record pot out when the caps are used up, 3 minutes after the last pot post", async () => {
    const r = await timed();
    for (let i = 0; i < 3; i++) await r.settles(i * 11, pot(String(i)));
    await r.settles(23, pot("9", 30_000n));
    await r.to(24);
    expect(r.at).toHaveLength(3);
    await r.to(26);
    expect(r.sizes().at(-1)).toBe("300");
    expect(r.at).toEqual([0, 11, 22, 25]);
  });

  it("keeps only the largest of the pots that wait", async () => {
    const r = await timed();
    await r.settles(0, pot("1", 40_000n));
    await r.settles(2, pot("2", 20_000n));
    await r.settles(4, pot("3", 30_000n));
    await r.settles(6, pot("4", 15_000n));
    await r.to(60);
    expect(r.sizes()).toEqual(["400", "300"]);
    expect(r.at).toEqual([0, 10]);
  });

  it("drops a pot that has waited more than 10 minutes", async () => {
    const r = await timed();
    await r.settles(0, pot("1"));
    await r.settles(2, pot("2"));
    r.down(true);
    await r.to(13);
    r.down(false);
    await r.to(30);
    expect(r.h.sent()).toHaveLength(1);
  });

  it("after a restart posts nothing that was there, and counts anew", async () => {
    const r = await timed([table([pot("1", 18_600n)])]);
    await r.to(5);
    expect(r.at).toEqual([]);
    await r.settles(6, pot("1", 18_600n), pot("2", 11_000n));
    expect(r.sizes()).toEqual(["110"]);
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
