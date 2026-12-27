// The page "Games" (PLAN §3.18): the operator plans an opening or a tournament, moves it or calls it off. The rules are
// eventsRepo's; this page only puts its refusals beside the field they are about. It gives the game server no command.
import { randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import {
  CLOSE_LEADS_MS,
  DEFAULT_CLOSE_CHOICE,
  DEFAULT_LEVEL_MINUTES,
  DEFAULT_MIN_PLAYERS,
  EVENT_NAME_MAX,
  eventMoment,
  isEventOver,
  LEAST_MIN_PLAYERS,
  LEVEL_MINUTES,
  MOST_MIN_PLAYERS,
  TOURNAMENT_TABLES,
  type CloseChoice,
  type EventKind,
  type EventView,
} from "@telcoinpoker/shared";
import type { Db } from "../../db/types";
import { EventRefused, eventsRepo } from "../../repos/events";
import { postAction } from "../app";
import type { AdminContext, PageModule } from "../context";
import { html, type Html } from "../html";
import { chips, NAV, shell, when } from "../layout";
import type { LiveTable } from "../serverStatus";
import { tableInText, tableLabel, type TableNumbers } from "../tables";
import { readGames, type Games } from "./read";

const BASE = "/admin/events";
const MAX_REASON = 200;
const MAX_ID = 2_147_483_647;

const DONE: ReadonlyMap<string, string> = new Map([
  ["game-plan", "The game is planned."],
  ["game-move", "The game is moved."],
  ["game-call-off", "The game is called off."],
]);

type Field = "name" | "time" | "table" | "levelMinutes" | "minPlayers" | "reason";

/** Every refusal the page can show, by its code in the address: only these words reach the page. */
const REFUSED: ReadonlyMap<string, { field: Field | null; text: string }> = new Map([
  ["name", { field: "name", text: `The name takes 1 to ${EVENT_NAME_MAX} characters.` }],
  ["past", { field: "time", text: "The time must be ahead." }],
  ["no-time", { field: "time", text: "Enter a date and a time." }],
  ["no-table", { field: "table", text: "Choose a table." }],
  ["no-list", { field: "table", text: "The list of tables could not be read, so nothing was planned. Try again." }],
  ["out-of-service", { field: "table", text: "That table is not in service. Choose another one." }],
  // The words are made from TABLE_NUMBERS in refusalIn, which names the table to choose.
  ["replaced", { field: "table", text: "That table has been replaced. Choose its replacement." }],
  ["kind-table", { field: "table", text: `Tournaments are played on tables ${TOURNAMENT_TABLES.join(" and ")}, and those take nothing else.` }],
  ["busy", { field: "table", text: "That table already has an event." }],
  ["level", { field: "levelMinutes", text: `The blinds double every ${LEVEL_MINUTES.join(", ")} minutes.` }],
  ["players", { field: "minPlayers", text: `The least number of players is ${LEAST_MIN_PLAYERS} to ${MOST_MIN_PLAYERS}.` }],
  ["reason", { field: "reason", text: `Say why, in 1 to ${MAX_REASON} characters.` }],
  ["late", { field: null, text: "That event can no longer be changed." }],
  ["gone", { field: null, text: "There is no such event." }],
  ["other", { field: null, text: "That change is not allowed." }],
]);

/** The code of a refusal of the repo, which has the same words. */
const codeOf = (error: EventRefused): string => [...REFUSED].find(([, refusal]) => refusal.text === error.message)?.[0] ?? "other";

/** Thrown inside an action's transaction, so that neither the work nor the log row is kept. */
class Refused extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/**
 * The time a form means. With the page's script, `utc` is the operator's own time turned into UTC, or "invalid"; without
 * it `utc` is empty and the date and time are UTC, as their labels say.
 */
function timeOf({ date, time, utc }: { date: string; time: string; utc: string }): number {
  if (/^\d{1,15}$/.test(utc)) return Number(utc);
  if (utc === "") {
    const at = Date.parse(`${date}T${time}:00Z`);
    // A day that is not in the calendar would roll over into the next month.
    if (/^\d{4}-\d\d-\d\d$/.test(date) && /^\d\d:\d\d$/.test(time) && !Number.isNaN(at) && new Date(at).toISOString().startsWith(date)) return at;
  }
  throw new Refused("no-time");
}

const text = z.string().max(1000).default("");
const closesField = z.enum(Object.keys(CLOSE_LEADS_MS) as [CloseChoice, ...CloseChoice[]]).default(DEFAULT_CLOSE_CHOICE);
const timeFields = { date: text, time: text, utc: text };
const planForm = z.object({
  id: z.uuid(),
  kind: z.enum(["open", "tournament"]),
  table: text,
  name: text,
  ...timeFields,
  closes: closesField,
  levelMinutes: z.coerce.number().int().default(DEFAULT_LEVEL_MINUTES),
  minPlayers: z.coerce.number().int().default(DEFAULT_MIN_PLAYERS),
});
const eventField = z.coerce.number().int().positive().max(MAX_ID);
const moveForm = z.object({ id: z.uuid(), event: eventField, ...timeFields, closes: closesField });
const callOffForm = z.object({ id: z.uuid(), event: eventField, reason: text });

const stamp = (ms: number): string => `${when(new Date(ms))} UTC`;
const KIND_NAME: Record<EventKind, string> = { open: "opening", tournament: "tournament" };
const named = (e: EventView, numbers: TableNumbers): string => `${tableInText(numbers, e.table)}, ${KIND_NAME[e.kind]} "${e.name}"`;

/** Does the work once and writes what it did into the log. Gives the refusal's code, or null. */
async function perform(ctx: AdminContext, req: FastifyRequest, id: string, kind: string, work: (tx: Db) => Promise<string>): Promise<string | null> {
  if (ctx.actions === null) throw new Error("actions are off");
  try {
    await ctx.actions.run({ id, operator: ctx.operator(req), kind, target: null, detail: "" }, async (tx) => {
      const detail = await work(tx);
      await tx.query("update admin_actions set detail = $2 where id = $1", [id, detail]);
    });
    return null;
  } catch (error) {
    if (error instanceof Refused) return error.code;
    if (error instanceof EventRefused) return codeOf(error);
    throw error;
  }
}

/** Back to the page, with the refusal and what was typed, so that nothing has to be typed again. */
const back = (kind: string, code: string | null, typed: Readonly<Record<string, string | number>>, anchor: string): string => {
  if (code === null) return `${BASE}?done=${kind}`;
  const query = new URLSearchParams({ refused: code, ...Object.fromEntries(Object.entries(typed).map(([k, v]) => [k, String(v).slice(0, 300)])) });
  return `${BASE}?${query}#${anchor}`;
};

type Query = Readonly<Record<string, unknown>>;
const said = (query: Query, key: string): string => {
  const value = query[key];
  return typeof value === "string" ? value : "";
};

/** The id of the table that now carries a number, when that is not the number itself. */
const replacementOf = (numbers: TableNumbers, number: number): number | undefined => [...numbers].find(([id, carried]) => carried === number && id !== number)?.[0];

/** The refusal the address names. A replaced table's also says which table to choose. */
function refusalIn(query: Query, numbers: TableNumbers): { field: Field | null; text: string } | undefined {
  const code = said(query, "refused");
  const number = Number(said(query, "table"));
  const id = code === "replaced" ? replacementOf(numbers, number) : undefined;
  return id === undefined ? REFUSED.get(code) : { field: "table", text: `Table ${number} has been replaced. Choose ${tableInText(numbers, id)}.` };
}

/** A form's refusal: the message under its field, and what ties the field to it. */
function problems(query: Query, prefix: string, mine: boolean, numbers: TableNumbers = new Map()): { note(field: Field): Html | false; mark(field: Field): Html | false } {
  const refusal = mine ? refusalIn(query, numbers) : undefined;
  const id = (field: Field): string => `${prefix}-${field}-error`;
  return {
    note: (field) => refusal?.field === field && html`<p class="bad" id="${id(field)}" role="alert">▲ ${refusal.text}</p>`,
    mark: (field) => refusal?.field === field && html` aria-invalid="true" aria-describedby="${id(field)}" autofocus`,
  };
}

const option = (value: string | number, label: string, chosen: string): Html =>
  html`<option value="${value}"${String(value) === chosen && html` selected`}>${label}</option>`;

const CLOSE_LABEL: Record<CloseChoice, string> = { at_once: "now", hour: "1 hour before", ten_minutes: "10 minutes before" };
const closesSelect = (chosen: string): Html =>
  html`<label>Stop new players<select name="closes">${(["at_once", "hour", "ten_minutes"] as const).map((c) => option(c, CLOSE_LABEL[c], chosen))}</select></label>`;

/** The date and time, and the field in which the script puts them as UTC. */
const timeInputs = (date: string, time: string, mark: Html | false): Html => html`<input type="hidden" name="utc" value="">
<label><span>Date <span data-zone>(UTC)</span></span><input type="date" name="date" value="${date}" required${mark}></label>
<label><span>Time <span data-zone>(UTC)</span></span><input type="time" name="time" value="${time}" required${mark}></label>`;

/** What a plan will do: the script fills it in from the form before it is sent. */
const summaryLine = html`<p class="note" data-summary aria-live="polite">Times are UTC. Telegram posts 1 hour before, 10 minutes before and at the start. People already seated may stay.</p>`;

function planSection(ctx: AdminContext, kind: EventKind, games: Games, tables: readonly LiveTable[] | null, query: Query): Html {
  const choice = (to: EventKind, label: string): Html =>
    html`<a href="${BASE}?kind=${to}#plan"${to === kind && html` aria-current="true"`}>${label}</a>`;
  const nav = html`<nav class="tabs" aria-label="Kind of game">${choice("open", "Open a table at a set time")}${choice("tournament", "Tournament")}</nav>`;
  if (ctx.actions === null) return html`<section><h2 id="plan">Plan a game</h2><p class="muted">Actions are off until WEB_ORIGIN is set.</p></section>`;

  const mine = said(query, "kind") === kind && said(query, "event") === "";
  const { note, mark } = problems(query, "plan", mine || said(query, "kind") === "", ctx.tableNumbers);
  const typed = (key: string, or = ""): string => (said(query, "refused") !== "" && said(query, key) !== "" ? said(query, key) : or);
  const takenBy = (table: number): EventView | undefined => games.ahead.find((e) => e.table === table);
  // Without the server's list the cash tables are not known here, so the number is typed.
  const ids = kind === "tournament" ? TOURNAMENT_TABLES : tables?.map((t) => t.id).filter((id) => !TOURNAMENT_TABLES.includes(id));
  const table =
    ids === undefined
      ? html`<label>Table ${ctx.tableNumbers.size === 0 ? "number" : "id"} (the game server gave no list)<input type="number" name="table" min="1" value="${typed("table")}" required${mark("table")}></label>`
      : html`<label>Table<select name="table" required${mark("table")}>${ids.map((id) => {
          const taken = takenBy(id);
          const label = tableLabel(ctx.tableNumbers, id);
          return taken === undefined ? option(id, label, typed("table")) : html`<option value="${id}" disabled>${label}, taken: ${taken.name}</option>`;
        })}</select></label>`;
  const settings =
    kind === "open"
      ? closesSelect(typed("closes", DEFAULT_CLOSE_CHOICE))
      : html`<label>Minutes per level<select name="levelMinutes"${mark("levelMinutes")}>${LEVEL_MINUTES.map((m) => option(m, `${m} minutes`, typed("levelMinutes", String(DEFAULT_LEVEL_MINUTES))))}</select></label>${note("levelMinutes")}
<label>Least players<select name="minPlayers"${mark("minPlayers")}>${Array.from({ length: MOST_MIN_PLAYERS - LEAST_MIN_PLAYERS + 1 }, (_, i) => LEAST_MIN_PLAYERS + i).map((n) => option(n, `${n} players`, typed("minPlayers", String(DEFAULT_MIN_PLAYERS))))}</select></label>${note("minPlayers")}`;
  const quick = (id: string, label: string): Html => html`<button type="button" data-quick="${id}" hidden>${label}</button>`;

  return html`<section><h2 id="plan">Plan a game</h2>${nav}
<form class="game" method="post" action="${BASE}/plan" data-game><input type="hidden" name="id" value="${randomUUID()}"><input type="hidden" name="kind" value="${kind}">
${table}${note("table")}
<label>Name<input type="text" name="name" value="${typed("name")}" maxlength="${EVENT_NAME_MAX}" autocomplete="off" required${mark("name")}></label>${note("name")}
<div class="row">${timeInputs(typed("date"), typed("time"), mark("time"))}</div>${note("time")}
<div class="choices">${quick("hour", "In 1 hour")}${quick("tonight", "Tonight 8 PM")}${quick("tomorrow", "Tomorrow 8 PM")}</div>
${settings}
${summaryLine}
<button class="main">${kind === "open" ? "Plan the opening" : "Plan the tournament"}</button></form></section>`;
}

const STATE_WORDS = {
  planned: "Planned",
  closed: "Taking no new players",
  seating: "Seats open",
  open: "Opened",
  running: "Running",
  finished: "Finished",
  called_off: "Called off",
} as const;

function stateWords(e: EventView, nowMs: number): string {
  const { state } = eventMoment(e, nowMs);
  if (e.kind === "tournament" && state === "closed") return "Planned";
  if (state === "seating" && nowMs >= e.startsAtMs) return "Waiting for players";
  return STATE_WORDS[state];
}

function seated(table: LiveTable | undefined): string {
  if (table === undefined) return "The game server gave no seats.";
  const bots = table.seats.filter((s) => s.bot).length;
  return `${table.seats.length} seated${bots > 0 ? ` (${bots} a house bot)` : ""}`;
}

const REASON_WORDS = { won: "won", out_of_chips: "out of chips", left: "left", removed: "removed" } as const;
const places = (e: EventView): Html | false =>
  e.results.length > 0 &&
  html`<ul class="places">${e.results.map((r) => html`<li>${r.place}. ${r.username || "no profile"}, ${REASON_WORDS[r.reason]}${BigInt(r.chips) > 0n && `, took ${chips(r.chips)} chips`}</li>`)}</ul>`;

const atTime = (ms: number): Html => html`<time data-ms="${ms}" datetime="${new Date(ms).toISOString()}">${stamp(ms)}</time>`;

function changeForms(e: EventView, nowMs: number, query: Query): Html {
  const mine = said(query, "event") === String(e.id);
  const ahead = e.startsAtMs > nowMs;
  const start = new Date(e.startsAtMs).toISOString();
  // Only a refused call-off comes back with a reason in the address.
  const calledOff = mine && said(query, "reason") !== "";

  const move = problems(query, `move-${e.id}`, mine);
  const lead = e.startsAtMs - e.closesAtMs;
  const closes = lead === CLOSE_LEADS_MS.hour ? "hour" : lead === CLOSE_LEADS_MS.ten_minutes ? "ten_minutes" : "at_once";
  const retyped = mine && said(query, "date") !== "";
  const moveForm =
    ahead &&
    html`<details${mine && !calledOff && html` open`}><summary>Move<span class="sr"> ${e.name}</span></summary>
<form class="game" method="post" action="${BASE}/move" data-game${!retyped && html` data-starts-at="${e.startsAtMs}"`}><input type="hidden" name="id" value="${randomUUID()}"><input type="hidden" name="event" value="${e.id}">
<div class="row">${timeInputs(retyped ? said(query, "date") : start.slice(0, 10), retyped ? said(query, "time") : start.slice(11, 16), move.mark("time"))}</div>${move.note("time")}
${e.kind === "open" && closesSelect(closes)}
<button>Move it</button></form></details>`;

  const off = problems(query, `call-off-${e.id}`, mine);
  return html`<div class="actions">${moveForm}<details${calledOff && html` open`}><summary>Call off<span class="sr"> ${e.name}</span></summary>
<form class="game" method="post" action="${BASE}/call-off"><input type="hidden" name="id" value="${randomUUID()}"><input type="hidden" name="event" value="${e.id}">
<label>Reason (players can read it)<input type="text" name="reason" value="${mine ? said(query, "reason").trim() : ""}" maxlength="${MAX_REASON}" autocomplete="off" required${off.mark("reason")}></label>${off.note("reason")}
<button>Confirm: call it off</button></form></details></div>`;
}

function comingCard(ctx: AdminContext, e: EventView, table: LiveTable | undefined, nowMs: number, query: Query): Html {
  const running = e.kind === "tournament" && e.startedAtMs !== null;
  const facts = running
    ? html`<div id="running-${e.id}" data-live><p>${table === undefined ? "The game server gave no blinds or seats." : html`Blinds ${chips(table.smallBlind)}/${chips(table.bigBlind)}, doubling every ${e.levelMinutes ?? 0} minutes. ${table.seats.length} players left.`}</p>${places(e)}</div>`
    : html`<p>${atTime(e.startsAtMs)}, <strong data-until="${e.startsAtMs}">${until(e.startsAtMs - nowMs)}</strong>. ${seated(table)}.</p>`;
  const change = running
    ? html`<p class="muted">It has started, so it cannot be moved or called off.</p>`
    : ctx.actions !== null && changeForms(e, nowMs, query);
  return html`<article class="game"><h3>${e.name}</h3><p>${tableLabel(ctx.tableNumbers, e.table)}, ${KIND_NAME[e.kind]}. <strong>${stateWords(e, nowMs)}</strong>.</p>${facts}${change}</article>`;
}

/** As the script counts it, to the minute: what a browser without it shows. */
function until(ms: number): string {
  if (ms <= 0) return "now";
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  return `in ${days > 0 ? `${days} d ` : ""}${Math.floor(minutes / 60) % 24} h ${minutes % 60} min`;
}

const pastCard = (e: EventView, nowMs: number, numbers: TableNumbers): Html =>
  html`<article class="game"><h3>${e.name}</h3><p>${tableLabel(numbers, e.table)}, ${KIND_NAME[e.kind]}, ${atTime(e.startsAtMs)}. <strong>${stateWords(e, nowMs)}</strong>${e.callOffReason !== null && `: ${e.callOffReason}`}</p>
${e.winner !== null && html`<p>Winner: ${e.winner}</p>`}${places(e)}</article>`;

/** The overview's line. */
export function nextGameLine(games: Games | null, nowMs: number, numbers: TableNumbers): Html {
  const link = html`<a href="${BASE}">Games</a>`;
  if (games === null) return html`<p class="warn">The games could not be read. ${link}</p>`;
  const [next] = games.ahead.filter((e) => !isEventOver(eventMoment(e, nowMs).state));
  if (next === undefined) return html`<p data-now="${nowMs}">No game is planned. ${link}</p>`;
  const time =
    next.startedAtMs !== null ? "running now" : html`${atTime(next.startsAtMs)} (<span data-until="${next.startsAtMs}">${until(next.startsAtMs - nowMs)}</span>)`;
  return html`<p data-now="${nowMs}">Next game: <strong>${next.name}</strong>, ${tableInText(numbers, next.table)}, ${time}. ${link}</p>`;
}

export const eventsPage: PageModule = (app, ctx) => {
  const failed = (error: unknown): void => app.log.error({ reason: error instanceof Error ? error.message : "unknown" }, "the dashboard could not read the games");

  app.get(BASE, async (req, reply) => {
    const query = req.query as Query;
    const nowMs = ctx.now();
    const [games, status] = await Promise.all([readGames(ctx.db, nowMs, failed), ctx.status()]);
    const kind: EventKind = said(query, "kind") === "tournament" ? "tournament" : "open";
    const done = DONE.get(said(query, "done"));
    const refusal = refusalIn(query, ctx.tableNumbers);
    const table = (id: number): LiveTable | undefined => status.tables?.find((t) => t.id === id);

    const body =
      games === null
        ? html`<p class="warn">The games could not be read.</p>`
        : html`${planSection(ctx, kind, games, status.tables, query)}
<section><h2>Coming up</h2><div class="games">${games.ahead.length > 0 ? games.ahead.map((e) => comingCard(ctx, e, table(e.table), nowMs, query)) : html`<p class="muted">No game is planned.</p>`}</div></section>
<section><h2>Past</h2><div class="games">${games.past.length > 0 ? games.past.map((e) => pastCard(e, nowMs, ctx.tableNumbers)) : html`<p class="muted">None yet.</p>`}</div></section>`;

    return reply.type("text/html; charset=utf-8").send(
      shell({ title: "Games", active: "events", nav: NAV, body: html`
<header data-now="${nowMs}"><h1>Games</h1><p class="bad" id="refresh" role="status"></p></header>
${done !== undefined && html`<p class="note" role="status">${done}</p>`}
${refusal !== undefined && html`<p class="note"${refusal.field === null && html` role="alert"`}>Nothing was done: ${refusal.text}</p>`}
${body}` }),
    );
  });

  postAction(app, ctx, {
    path: `${BASE}/plan`,
    body: planForm,
    handle: async (req, { id, ...typed }) => {
      // Only a table the game server has in service takes an event: an event on any other would never open.
      const { tables } = await ctx.status();
      const code = await perform(ctx, req, id, "game-plan", async (tx) => {
        if (!/^[1-9]\d{0,8}$/.test(typed.table)) throw new Refused("no-table");
        if (tables === null) throw new Refused("no-list");
        if (replacementOf(ctx.tableNumbers, Number(typed.table)) !== undefined) throw new Refused("replaced");
        if (!tables.some((t) => t.id === Number(typed.table))) throw new Refused("out-of-service");
        const event = await eventsRepo(tx).plan(
          {
            table: Number(typed.table),
            kind: typed.kind,
            name: typed.name,
            startsAtMs: timeOf(typed),
            closes: typed.closes,
            levelMinutes: typed.levelMinutes,
            minPlayers: typed.minPlayers,
            createdBy: ctx.operator(req),
          },
          ctx.now(),
        );
        return `${named(event, ctx.tableNumbers)}, ${stamp(event.startsAtMs)}`;
      });
      const { utc: _utc, ...kept } = typed;
      return back("game-plan", code, kept, "plan");
    },
  });

  postAction(app, ctx, {
    path: `${BASE}/move`,
    body: moveForm,
    handle: async (req, { id, ...typed }) => {
      const code = await perform(ctx, req, id, "game-move", async (tx) => {
        const event = await eventsRepo(tx).move(typed.event, { startsAtMs: timeOf(typed), closes: typed.closes }, ctx.now());
        return `${named(event, ctx.tableNumbers)}, moved to ${stamp(event.startsAtMs)}`;
      });
      return back("game-move", code, { event: typed.event, date: typed.date, time: typed.time }, "refresh");
    },
  });

  postAction(app, ctx, {
    path: `${BASE}/call-off`,
    body: callOffForm,
    handle: async (req, { id, event, reason }) => {
      const why = reason.trim();
      const code = await perform(ctx, req, id, "game-call-off", async (tx) => {
        if (why === "" || why.length > MAX_REASON) throw new Refused("reason");
        const off = await eventsRepo(tx).callOff(event, why, ctx.now());
        return `${named(off, ctx.tableNumbers)}, called off: ${why}`;
      });
      // A space keeps the form open when the reason was empty.
      return back("game-call-off", code, { event, reason: why || " " }, "refresh");
    },
  });
};
