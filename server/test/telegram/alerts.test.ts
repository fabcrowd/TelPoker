// The alerts in the group when a player sits down: few messages, right numbers, and no name of a player.
import { describe, expect, it } from "vitest";
import { buttons, GROUP, harness, WEB, type Options } from "./harness";

const POLL_MS = 20_000;
const MINUTE_MS = 60_000;

type Seat = { seat: number; bot: boolean; username: string };
const person = (seat: number): Seat => ({ seat, bot: false, username: `Secret_${seat}` });
const bot = (seat: number): Seat => ({ seat, bot: true, username: `Bot_${seat}` });

const table = (seats: Seat[] = [], extra: Record<string, unknown> = {}) => ({
  id: 1, name: "Table 1", smallBlind: "1", bigBlind: "2", minBuyIn: "3", maxBuyIn: "4", maxSeats: 6, seats, status: "running", claims: [], held: [], ...extra,
});

/** A bot with the alerts running, after its first read of `first`. */
async function room(first: object[] = [table()], options: Options = {}) {
  let tables = first;
  let down = false;
  const stop = new AbortController();
  const h = harness({
    routes: { "/api/tables": () => (down ? { status: 503, body: { success: false } } : { body: { success: true, data: tables } }) },
    signal: stop.signal,
    ...options,
  });
  await h.clock.advance(0);
  return {
    h,
    stop,
    /** The site now answers this, and the next read happens. */
    async now(...next: object[]) {
      tables = next;
      await h.clock.advance(POLL_MS);
    },
    down: (value: boolean) => void (down = value),
    wait: (ms: number) => h.clock.advance(ms),
    edits: () => h.of("editMessageText"),
    deletes: () => h.of("deleteMessage"),
  };
}

const ONE = "A player just sat down at Table 1. 5 seats are open.\nTest chips have no value.";

describe("when an alert is sent", () => {
  it("says nothing about who sits at the first read", async () => {
    const r = await room([table([person(0), person(1)])]);
    await r.wait(5 * MINUTE_MS);
    expect(r.h.calls).toEqual([]);
    expect(r.h.fetched.length).toBeGreaterThan(5);
  });

  it("announces the first player to the group, with no name and a button to that table", async () => {
    const r = await room();
    await r.now(table([person(0)]));
    expect(r.h.sent()).toHaveLength(1);
    const sent = r.h.last();
    expect(sent.chat_id).toBe(GROUP);
    expect(sent.text).toBe(ONE);
    expect(sent.parse_mode).toBeUndefined();
    expect(buttons(sent)).toEqual([{ text: "Join Table 1", url: `${WEB}/table/1` }]);
    expect(JSON.stringify(r.h.calls)).not.toContain("Secret_");
  });

  it("reads about every 20 seconds and stays silent while nothing changes", async () => {
    const r = await room();
    await r.now(table([person(0)]));
    const reads = r.h.fetched.length;
    await r.wait(3 * POLL_MS);
    expect(r.h.fetched.length).toBe(reads + 3);
    expect(r.h.methods()).toEqual(["sendMessage"]);
  });

  it("edits instead of sending again inside 30 minutes", async () => {
    const r = await room();
    await r.now(table([person(0)]));
    await r.now(table([person(0), person(1), person(2), person(3)]));
    expect(r.h.sent()).toHaveLength(1);
    expect(r.edits()).toHaveLength(1);
    expect(r.edits()[0]).toMatchObject({ chat_id: GROUP, message_id: 7001, text: "Table 1: 4 players are seated and 2 seats are open.\nTest chips have no value." });
    expect(buttons(r.edits()[0]!)).toHaveLength(1);
  });

  it("sends anew after 30 minutes and deletes the older alert", async () => {
    const r = await room();
    await r.now(table([person(0)]));
    await r.wait(30 * MINUTE_MS);
    await r.now(table([person(0), person(1)]));
    expect(r.h.sent()).toHaveLength(2);
    expect(r.h.last().text).toBe("A player just joined Table 1. 2 players are seated and 4 seats are open.\nTest chips have no value.");
    expect(r.deletes()).toEqual([{ chat_id: GROUP, message_id: 7001 }]);
  });

  const many = (seats: Seat[]) => [1, 2, 3, 4].map((id) => table(seats, { id, name: `Table ${id}` }));

  it("sends at most 3 alerts an hour in the group", async () => {
    const r = await room(many([]));
    await r.now(...many([person(0)]));
    expect(r.h.sent()).toHaveLength(3);
    await r.wait(58 * MINUTE_MS);
    await r.now(...many([person(0), person(1)]));
    expect(r.h.sent()).toHaveLength(3);
    await r.wait(2 * MINUTE_MS);
    await r.now(...many([person(0), person(1), person(2)]));
    expect(r.h.sent()).toHaveLength(6);
  });

  it("sends at most 12 alerts in any 24 hours", async () => {
    const r = await room(many([]));
    let players = 0;
    const rise = async () => {
      players++;
      await r.now(...many(Array.from({ length: players }, (_, i) => person(i))));
    };
    for (let hour = 0; hour < 5; hour++) {
      await rise();
      await r.wait(61 * MINUTE_MS);
    }
    expect(r.h.sent()).toHaveLength(12);
    // A day after the first three, there is room again. Edits were never counted.
    await r.wait(19 * 60 * MINUTE_MS);
    players = 0;
    await r.now(...many([]));
    await rise();
    expect(r.h.sent()).toHaveLength(15);
  });

  it("is never caused by a house bot", async () => {
    const r = await room();
    await r.now(table([bot(0)]));
    await r.now(table([bot(0), bot(1)]));
    expect(r.h.calls).toEqual([]);
  });

  it("counts a bot beside a player as a taken seat and not as a player", async () => {
    const r = await room();
    await r.now(table([person(0)]));
    await r.now(table([person(0), bot(1), bot(2)]));
    expect(r.h.sent()).toHaveLength(1);
    expect(r.edits()[0]!.text).toBe("Table 1: 1 player is seated and 3 seats are open.\nTest chips have no value.");
  });

  it("does not count a held seat that nobody sits in as open", async () => {
    const r = await room();
    await r.now(table([person(0)], { held: [{ seat: 0, username: "Secret_0" }, { seat: 3, username: null }, { seat: 4, username: "" }, { seat: 5, username: "" }, { seat: 2, username: "" }] }));
    expect(r.h.last().text).toBe("A player just sat down at Table 1. 1 seat is open.\nTest chips have no value.");
  });

  it.each(["halted", "stopped"])("sends nothing for a %s table", async (status) => {
    const r = await room();
    await r.now(table([person(0)], { status }));
    expect(r.h.calls).toEqual([]);
  });

  it("sends nothing when the table is full at once", async () => {
    const r = await room();
    await r.now(table([0, 1, 2, 3, 4, 5].map(person)));
    expect(r.h.calls).toEqual([]);
  });

  it("follows the lobby: a full table with a bot seat to take can be joined", async () => {
    const r = await room();
    await r.now(table([person(0), bot(1), bot(2), bot(3), bot(4), bot(5)], { claims: [5] }));
    expect(r.h.last().text).toBe("A player just sat down at Table 1. 4 bot seats can be taken.\nTest chips have no value.");
    expect(buttons(r.h.last())).toHaveLength(1);
    await r.now(table([person(0), bot(1), bot(2), bot(3), bot(4), bot(5)], { claims: [2, 3, 4, 5] }));
    expect(r.edits().at(-1)!.text).toBe("Table 1: 1 player is seated and 1 bot seat can be taken.\nTest chips have no value.");
  });

  it("never says that somebody just came when somebody left", async () => {
    const r = await room();
    await r.now(table([0, 1, 2].map(person)));
    await r.wait(2 * POLL_MS);
    // The same numbers as the new alert said: nothing to edit, whatever the words.
    expect(r.h.methods()).toEqual(["sendMessage"]);
    await r.now(table([0, 1, 2, 3, 4].map(person)));
    await r.now(table([person(0)]));
    expect(r.edits().map((e) => e.text)).toEqual([
      "Table 1: 5 players are seated and 1 seat is open.\nTest chips have no value.",
      "Table 1: 1 player is seated and 5 seats are open.\nTest chips have no value.",
    ]);
  });
});

describe("a send that fails", () => {
  const failing = () => {
    const state = { fail: true };
    const answer: Options["answer"] = (method) => (method === "sendMessage" && state.fail ? { ok: false, error_code: 429, description: "Too Many Requests" } : undefined);
    return { state, answer };
  };

  it("is dropped: Telegram may have posted it and lost the reply, so a second send could repeat it", async () => {
    const { answer } = failing();
    const r = await room([table()], { answer });
    await r.now(table([person(0)]));
    await r.wait(60 * MINUTE_MS);
    expect(r.h.sent()).toHaveLength(1);
    expect(r.h.lines).toHaveLength(1);
  });

  it("does not keep the next arrival from being announced", async () => {
    const { state, answer } = failing();
    const r = await room([table()], { answer });
    await r.now(table([person(0)]));
    state.fail = false;
    await r.now(table([person(0), person(1)]));
    expect(r.h.sent()).toHaveLength(2);
    expect(r.h.last().text).toBe("A player just joined Table 1. 2 players are seated and 4 seats are open.\nTest chips have no value.");
  });

  it("is not tried again once the player has left", async () => {
    const { state, answer } = failing();
    const r = await room([table()], { answer });
    await r.now(table([person(0)]));
    state.fail = false;
    await r.now(table());
    expect(r.h.sent()).toHaveLength(1);
  });

  it("is another thing than an arrival the caps held back, which is not tried again", async () => {
    const tables = (seats: Seat[]) => [1, 2, 3, 4].map((id) => table(seats, { id, name: `Table ${id}` }));
    const r = await room(tables([]));
    await r.now(...tables([person(0)]));
    await r.wait(2 * 60 * MINUTE_MS);
    expect(r.h.sent()).toHaveLength(3);
  });
});

describe("a send whose outcome is unknown", () => {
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
  const four = (seats: Seat[]) => [1, 2, 3, 4].map((id) => table(seats, { id, name: `Table ${id}` }));

  it.each(lost)("uses up the table's 30 minutes: %s", async (_what, options) => {
    const r = await room([table()], options);
    await r.now(table([person(0)]));
    await r.now(table([person(0), person(1)]));
    expect(r.h.sent()).toHaveLength(1);
    // There is no message id, so there is nothing to edit.
    expect(r.edits()).toEqual([]);
    await r.wait(30 * MINUTE_MS);
    await r.now(table([person(0), person(1), person(2)]));
    expect(r.h.sent()).toHaveLength(2);
  });

  it.each(lost)("counts towards the group's hourly cap: %s", async (_what, options) => {
    const r = await room(four([]), options);
    await r.now(...four([person(0)]));
    expect(r.h.sent()).toHaveLength(3);
  });

  it.each([400, 429])("is another thing than a refusal with %i, which uses up neither", async (code) => {
    const r = await room(four([]), { answer: (method) => (method === "sendMessage" ? { ok: false, error_code: code, description: "no" } : undefined) });
    await r.now(...four([person(0)]));
    await r.now(...four([person(0), person(1)]));
    expect(r.h.sent()).toHaveLength(8);
  });
});

describe("the alert afterwards", () => {
  it("says that the table is full and drops the button", async () => {
    const r = await room();
    await r.now(table([person(0)]));
    await r.now(table([0, 1, 2, 3, 4, 5].map(person)));
    expect(r.h.sent()).toHaveLength(1);
    expect(r.edits()[0]!.text).toBe("Table 1 is full now.\nTest chips have no value.");
    expect(buttons(r.edits()[0]!)).toEqual([]);
  });

  it.each([
    ["the last player has left", table([bot(0)])],
    ["the table halts", table([person(0)], { status: "halted" })],
    ["the table stops", table([person(0)], { status: "stopped" })],
  ])("is deleted when %s", async (_what, next) => {
    const r = await room();
    await r.now(table([person(0)]));
    await r.now(next);
    await r.wait(POLL_MS);
    expect(r.deletes()).toEqual([{ chat_id: GROUP, message_id: 7001 }]);
  });

  it("is deleted when the table is no longer listed", async () => {
    const r = await room();
    await r.now(table([person(0)]));
    await r.now();
    expect(r.deletes()).toHaveLength(1);
  });

  it("is not sent again inside 30 minutes after it was deleted", async () => {
    const r = await room();
    await r.now(table([person(0)]));
    await r.now(table());
    await r.now(table([person(0)]));
    expect(r.h.sent()).toHaveLength(1);
  });

  it("is forgotten when a person deleted it by hand", async () => {
    const r = await room([table()], {
      answer: (method) => (method === "editMessageText" ? { ok: false, error_code: 400, description: "Bad Request: message to edit not found" } : undefined),
    });
    await r.now(table([person(0)]));
    await r.now(table([person(0), person(1)]));
    await r.now(table([person(0), person(1), person(2)]));
    expect(r.h.methods()).toEqual(["sendMessage", "editMessageText"]);
    expect(r.h.lines).toHaveLength(1);
    await r.wait(30 * MINUTE_MS);
    await r.now(table([0, 1, 2, 3].map(person)));
    expect(r.h.methods()).toEqual(["sendMessage", "editMessageText", "sendMessage"]);
  });

  it("tries a failed edit again at the next read", async () => {
    let fail = true;
    const r = await room([table()], { answer: (method) => (method === "editMessageText" && fail ? { ok: false, error_code: 429, description: "Too Many Requests" } : undefined) });
    await r.now(table([person(0)]));
    await r.now(table([person(0), person(1)]));
    fail = false;
    await r.wait(POLL_MS);
    await r.wait(POLL_MS);
    expect(r.edits()).toHaveLength(2);
  });

  it("does not let a failed send use up the 30 minutes", async () => {
    let fail = true;
    const r = await room([table()], { answer: (method) => (method === "sendMessage" && fail ? { ok: false, error_code: 400, description: "Bad Request: chat not found" } : undefined) });
    await r.now(table([person(0)]));
    expect(r.h.lines).toHaveLength(1);
    fail = false;
    await r.now(table([person(0), person(1)]));
    expect(r.h.sent()).toHaveLength(2);
    expect(r.edits()).toEqual([]);
  });

  const refused = (description: string, state = { fail: true }): Options => ({
    answer: (method) => (method === "deleteMessage" && state.fail ? { ok: false, error_code: 400, description } : undefined),
  });

  it.each(["Bad Request: message can't be deleted", "Bad Request: message to delete not found"])("only logs, and asks once, after: %s", async (description) => {
    const r = await room([table()], refused(description));
    await r.now(table([person(0)]));
    await r.now(table());
    await r.wait(3 * POLL_MS);
    expect(r.deletes()).toHaveLength(1);
    expect(r.h.lines).toHaveLength(1);
  });

  it("tries a failed delete again at each read until it works, and logs it once", async () => {
    const state = { fail: true };
    const r = await room([table()], refused("Too Many Requests", state));
    await r.now(table([person(0)]));
    await r.now(table());
    await r.wait(2 * POLL_MS);
    expect(r.deletes()).toHaveLength(3);
    state.fail = false;
    await r.wait(3 * POLL_MS);
    expect(r.deletes()).toHaveLength(4);
    expect(r.h.lines).toHaveLength(1);
  });

  it("does not lose the older alert that a new one replaces", async () => {
    const state = { fail: true };
    const r = await room([table()], refused("Too Many Requests", state));
    await r.now(table([person(0)]));
    await r.wait(30 * MINUTE_MS);
    await r.now(table([person(0), person(1)]));
    state.fail = false;
    await r.wait(3 * POLL_MS);
    expect(r.deletes()).toEqual(Array(2).fill({ chat_id: GROUP, message_id: 7001 }));
  });

  it("gives a delete up after the 48 hours in which Telegram allows it", async () => {
    const r = await room([table()], refused("Too Many Requests"));
    await r.now(table([person(0)]));
    await r.now(table());
    await r.wait(48 * 60 * MINUTE_MS);
    const tried = r.deletes().length;
    expect(tried).toBeGreaterThan(100);
    await r.wait(10 * POLL_MS);
    expect(r.deletes()).toHaveLength(tried);
    expect(r.h.lines).toHaveLength(1);
  });
});

describe("the reads", () => {
  it("keeps what it knew across a failed read", async () => {
    const r = await room();
    r.down(true);
    await r.wait(3 * POLL_MS);
    r.down(false);
    await r.now(table([person(0)]));
    expect(r.h.sent()).toHaveLength(1);
    r.down(true);
    await r.wait(3 * POLL_MS);
    expect(r.h.methods()).toEqual(["sendMessage"]);
    expect(r.h.lines.length).toBeGreaterThan(0);
  });

  it("takes the first read that succeeds as the baseline", async () => {
    let up = false;
    const stop = new AbortController();
    const h = harness({
      routes: { "/api/tables": () => (up ? { body: { success: true, data: [table([person(0)])] } } : { status: 503, body: {} }) },
      signal: stop.signal,
    });
    await h.clock.advance(0);
    up = true;
    await h.clock.advance(3 * POLL_MS);
    expect(h.calls).toEqual([]);
  });

  it("never starts a read while one is still on its way", async () => {
    let reads = 0;
    let release = (): void => undefined;
    const slow = (async () => {
      reads++;
      if (reads === 1) await new Promise<void>((resolve) => (release = resolve));
      return new Response(JSON.stringify({ success: true, data: [] }));
    }) as typeof fetch;
    const stop = new AbortController();
    const h = harness({ fetch: slow, signal: stop.signal });
    const first = h.clock.advance(0);
    await h.clock.advance(5 * MINUTE_MS);
    expect(reads).toBe(1);
    release();
    await first;
    // The first advance leaves the clock where it began, and the next read was set from the later time.
    await h.clock.advance(5 * MINUTE_MS + POLL_MS);
    expect(reads).toBeGreaterThan(1);
  });

  it("stops at shutdown", async () => {
    const r = await room();
    r.stop.abort();
    const reads = r.h.fetched.length;
    await r.now(table([person(0)]));
    await r.wait(5 * MINUTE_MS);
    expect(r.h.fetched.length).toBe(reads);
    expect(r.h.calls).toEqual([]);
  });

  it.each([
    ["both settings that read the tables are off", { tableAlerts: false, potAlerts: false }],
    ["there is no group", { groupId: null }],
  ])("does not happen when %s", async (_what, env) => {
    const r = await room([table()], { env });
    await r.now(table([person(0)]));
    expect(r.h.fetched).toEqual([]);
    expect(r.h.calls).toEqual([]);
  });
});

describe("a table's name", () => {
  it("is cleaned, so that it can carry no link, mention or markup", async () => {
    const odd = { name: "<b>@evil_bot</b> https://evil.example" };
    const r = await room([table([], odd)]);
    await r.now(table([person(0)], odd));
    const sent = r.h.last();
    const name = buttons(sent)[0]!.text;
    expect(name).not.toMatch(/[<>@_/:.]/);
    expect(sent.text).not.toMatch(/[<>@_/:]|evil\.example/);
    expect(name).toContain("evil");
  });

  it("is replaced by the table's number when nothing is left of it", async () => {
    const r = await room([table([], { name: "@@@" })]);
    await r.now(table([person(0)], { name: "@@@" }));
    expect(r.h.last().text).toBe(ONE);
  });
});
