// The dashboard's chat page (the newest messages and who is muted) and its log of the operator's actions.
import { z } from "zod";
import type { ActionRow } from "./actions";
import type { PageModule } from "./context";
import { html, type Html } from "./html";
import { count, grid, link, NAV, shell, when } from "./layout";
import { actionForm, outcomeNote } from "./players/support";

const MESSAGES_SHOWN = 100;
const ACTIONS_PER_PAGE = 100;
const MAX_PAGE = 100_000;

interface Message {
  id: number;
  address: string;
  username: string;
  body: string;
  table_id: number | null;
  created_at: Date;
  removed_at: Date | null;
}

interface Mute {
  address: string;
  username: string;
  muted_until: Date;
}

interface LogRow extends ActionRow {
  username: string | null;
}

const player = (address: string, username: string | null): Html => link(`/admin/players/${address}`, username ?? address);

export const chatPage: PageModule = (app, ctx) => {
  const read = async <T>(work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (error) {
      app.log.error({ reason: error instanceof Error ? error.message : "unknown" }, "the dashboard could not read the database");
      return null;
    }
  };

  app.get("/admin/chat", async (req, reply) => {
    const data = await read(() =>
      Promise.all([
        ctx.db.query<Message>("select m.id, m.address, p.username, m.body, m.table_id, m.created_at, m.removed_at from chat_messages m join players p on p.address = m.address order by m.id desc limit $1::int", [MESSAGES_SHOWN]),
        ctx.db.query<Mute>("select c.address, p.username, c.muted_until from chat_mutes c join players p on p.address = c.address where c.muted_until > now() order by c.muted_until, c.address"),
      ]),
    );
    const on = ctx.actions !== null;
    const unread = "The database gave no answer.";

    const messages = grid(
      html`<th>Time (UTC)</th><th>Player</th><th>Message</th><th>State</th>`,
      (data?.[0] ?? []).map((m) => {
        const state = m.removed_at !== null ? html`<span class="muted">removed ${when(m.removed_at)}</span>` : on && actionForm("/admin/chat/remove", { message: String(m.id) }, "Remove");
        return html`<tr><td>${when(m.created_at)}</td><th>${player(m.address, m.username)}</th><td class="wrap">${m.table_id !== null && html`<span class="muted">Table ${String(m.table_id)}:</span> `}${m.body}</td><td>${state}</td></tr>`;
      }),
      4,
      data === null ? unread : "No messages.",
    );
    const mutes = grid(
      html`<th>Player</th><th>Muted until (UTC)</th><th>Action</th>`,
      (data?.[1] ?? []).map((m) => html`<tr><th>${player(m.address, m.username)}</th><td>${when(m.muted_until)}</td><td>${on && actionForm("/admin/players/unmute", { address: m.address }, "Unmute")}</td></tr>`),
      3,
      data === null ? unread : "Nobody is muted.",
    );

    return reply.type("text/html; charset=utf-8").send(
      shell({ title: "Chat", active: "chat", nav: NAV, body: html`
<header><h1>Chat</h1></header>
${outcomeNote(req.query as Record<string, unknown>)}
<section><h2>Newest messages</h2>
<p class="muted">Unlike a moderator's action in the chat itself, what is done here reaches open chat pages only when they next load.${!on && " Actions are off until WEB_ORIGIN is set."}</p>
${messages}<p class="muted">The newest ${MESSAGES_SHOWN}.</p></section>
<section><h2>Muted now</h2>${mutes}</section>` }),
    );
  });

  app.get("/admin/actions", async (req, reply) => {
    const query = z.object({ page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1) }).safeParse(req.query);
    if (!query.success) return reply.code(400).type("text/plain").send("Invalid page.");
    const { page } = query.data;
    // Read here and not through ctx.actions.list, which cannot page. The table is made by the first action.
    const rows = await read(async () => {
      const [table] = await ctx.db.query<{ there: boolean }>("select to_regclass('admin_actions') is not null as there");
      if (table?.there !== true) return [];
      return ctx.db.query<LogRow>(
        `select a.id, a.at, a.operator, a.kind, a.target, a.detail, p.username
           from admin_actions a left join players p on p.address = a.target
          order by a.at desc, a.id limit $1::int offset $2::int`,
        // One more than shown, to know whether there is an older page.
        [ACTIONS_PER_PAGE + 1, (page - 1) * ACTIONS_PER_PAGE],
      );
    });
    const shown = (rows ?? []).slice(0, ACTIONS_PER_PAGE);
    const table = grid(
      html`<th>Time (UTC)</th><th>Operator</th><th>Action</th><th>Player</th><th>Detail</th>`,
      shown.map((a) => html`<tr><td>${when(a.at)}</td><td>${a.operator}</td><td>${a.kind}</td><th>${a.target === null ? "–" : player(a.target, a.username)}</th><td class="wrap">${a.detail}</td></tr>`),
      5,
      rows === null ? "The database gave no answer." : "Nothing done yet.",
    );
    const to = (other: number, text: string): Html => link(`/admin/actions?page=${other}`, text);

    return reply.type("text/html; charset=utf-8").send(
      shell({ title: "Log", active: "log", nav: NAV, body: html`
<header><h1>Log</h1></header>
${ctx.actions === null && html`<p class="note">Actions are off until WEB_ORIGIN is set.</p>`}
<section>${table}
<p class="pages muted"><span>Page ${count(page)}, newest first.</span>${page > 1 && to(page - 1, "Newer")}${(rows?.length ?? 0) > ACTIONS_PER_PAGE && to(page + 1, "Older")}</p></section>` }),
    );
  });
};
