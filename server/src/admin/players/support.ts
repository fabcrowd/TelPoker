// What the operator can do for a player: mute, unmute and remove a chat message, end their sign-ins, exclude and include
// them, and let a failed test-TEL claim be tried again. The forms for one player are a section of their profile.
import { randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { Db } from "../../db/types";
import { postAction } from "../app";
import type { AdminContext, PageModule, ProfilePlayer, ProfileSection } from "../context";
import { html, type Html } from "../html";
import { chips, link } from "../layout";

/** As long as a moderator's mute (CHAT_MUTE_HOURS of the game server, which the dashboard does not import). */
const MUTE_HOURS = 24;
const MAX_NOTE = 200;
const MAX_MESSAGE_ID = 2_147_483_647;

const DONE = new Map([
  ["chat-mute", "Muted for 24 hours. Their messages are removed."],
  ["chat-unmute", "The mute is ended."],
  ["chat-remove", "The message is removed."],
  ["sign-out", "Their web sign-ins are ended."],
  ["exclude", "The player is excluded."],
  ["exclusion-cleared", "The exclusion is cleared."],
  ["claim-reset", "The failed claim is removed. The player can claim again."],
]);

const REFUSED = new Map([
  ["unknown", "Nothing was done: there is no such player."],
  ["not-muted", "Nothing was done: this player is not muted."],
  ["no-message", "Nothing was done: that message is gone or removed already."],
  ["no-sessions", "Nothing was done: this player has no sign-in to end."],
  ["already-excluded", "Nothing was done: this player is excluded already. Clear that exclusion first."],
  ["not-excluded", "Nothing was done: this player is not excluded."],
  ["confirm", `Nothing was done: type the player's username exactly, and a note of 1 to ${MAX_NOTE} characters.`],
  ["no-failed-claim", "Nothing was done: this player has no failed claim."],
]);

/** How the last action ended, from the query of the page it led back to. Only words from the lists above reach the page. */
export function outcomeNote(query: Readonly<Record<string, unknown>>): Html | false {
  const said = (from: ReadonlyMap<string, string>, key: unknown): string | undefined => (typeof key === "string" ? from.get(key) : undefined);
  const text = said(DONE, query.done) ?? said(REFUSED, query.refused);
  return text !== undefined && html`<p class="note" role="status">${text}</p>`;
}

/** Thrown inside an action's transaction, so that neither the work nor the log row is kept. */
class Refused extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

interface Outcome {
  detail: string;
  /** Lower case. */
  target: string;
}

/**
 * Runs one action once. What it did is known only inside the transaction, so the work gives the log row its target and
 * detail. The result is the refusal's code, or null.
 */
async function perform(ctx: AdminContext, req: FastifyRequest, id: string, kind: string, work: (tx: Db) => Promise<Outcome>): Promise<string | null> {
  if (ctx.actions === null) throw new Error("actions are off");
  try {
    await ctx.actions.run({ id, operator: ctx.operator(req), kind, target: null, detail: "" }, async (tx) => {
      const { target, detail } = await work(tx);
      await tx.query("update admin_actions set target = $2, detail = $3 where id = $1", [id, target, detail]);
    });
    return null;
  } catch (error) {
    if (error instanceof Refused) return error.code;
    throw error;
  }
}

/** The player's row, held until the action ends. */
async function lockPlayer(tx: Db, address: string): Promise<{ username: string; excluded_reason: string | null }> {
  const [player] = await tx.query<{ username: string; excluded_reason: string | null }>("select username, excluded_reason from players where address = $1 for update", [address]);
  if (player === undefined) throw new Refused("unknown");
  return player;
}

const addressField = z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform((a) => a.toLowerCase());
const playerForm = z.object({ id: z.uuid(), address: addressField });

export const supportActions: PageModule = (app, ctx) => {
  // The gift routes are added before the modules, and only when gifts are on.
  if (app.hasRoute({ method: "GET", url: "/admin/gift" })) withGifts.add(ctx);

  /** A route about one player, which leads back to the support section of their profile. */
  const playerAction = <S extends z.ZodType<{ id: string; address: string }>>(name: string, kind: string, body: S, work: (tx: Db, data: z.output<S>, req: FastifyRequest) => Promise<string>): void =>
    postAction(app, ctx, {
      path: `/admin/players/${name}`,
      body,
      handle: async (req, data) => {
        const { id, address } = data as { id: string; address: string };
        const code = await perform(ctx, req, id, kind, async (tx) => {
          await lockPlayer(tx, address);
          return { target: address, detail: await work(tx, data, req) };
        });
        return `/admin/players/${address}?${code === null ? `done=${kind}` : `refused=${code}`}#support`;
      },
    });

  playerAction("mute", "chat-mute", playerForm, async (tx, { address }, req) => {
    // The statements of the game server's chat repo (muteAuthor), so that the tables end up as after a moderator's mute.
    const by = ctx.operator(req).toLowerCase();
    await tx.query(
      `insert into chat_mutes (address, muted_until, muted_by) values ($1, now() + make_interval(hours => $2::int), $3)
       on conflict (address) do update set muted_until = excluded.muted_until, muted_by = excluded.muted_by`,
      [address, MUTE_HOURS, by],
    );
    const removed = await tx.query("update chat_messages set removed_at = now(), removed_by = $2 where address = $1 and removed_at is null returning id", [address, by]);
    return `muted for ${MUTE_HOURS} hours, ${removed.length} messages removed`;
  });

  playerAction("unmute", "chat-unmute", playerForm, async (tx, { address }) => {
    const ended = await tx.query("delete from chat_mutes where address = $1 and muted_until > now() returning address", [address]);
    if (ended.length === 0) throw new Refused("not-muted");
    return "mute ended";
  });

  playerAction("sign-out", "sign-out", playerForm, async (tx, { address }) => {
    const ended = await tx.query<{ live: boolean }>("delete from sessions where address = $1 returning expires_at > now() as live", [address]);
    if (ended.length === 0) throw new Refused("no-sessions");
    return `${ended.filter((s) => s.live).length} sign-ins ended, ${ended.length} session rows deleted`;
  });

  playerAction("exclude", "exclude", playerForm.extend({ reason: z.enum(["staff", "self_excluded", "compliance"]) }), async (tx, { address, reason }) => {
    const set = await tx.query("update players set excluded_reason = $2 where address = $1 and excluded_reason is null returning address", [address, reason]);
    if (set.length === 0) throw new Refused("already-excluded");
    return reason;
  });

  // Lengths are judged below, so that a wrong entry is answered in words on the profile.
  const includeForm = playerForm.extend({ username: z.string().max(1000).default(""), note: z.string().trim().max(1000).default("") });
  playerAction("include", "exclusion-cleared", includeForm, async (tx, { address, username, note }) => {
    const player = await lockPlayer(tx, address);
    const reason = player.excluded_reason;
    if (reason === null) throw new Refused("not-excluded");
    if (note.length > MAX_NOTE || (reason !== "staff" && (username !== player.username || note === ""))) throw new Refused("confirm");
    await tx.query("update players set excluded_reason = null where address = $1", [address]);
    return note === "" ? `was ${reason}` : `was ${reason}; note: ${note}`;
  });

  playerAction("claim-reset", "claim-reset", playerForm, async (tx, { address }) => {
    // Only a failed row: its transfer was mined and reverted, so no payment can come of it any more.
    const [gone] = await tx.query<{ tx_hash: string; amount_wei: string }>(
      "delete from faucet_claims where address = $1 and failed_at is not null returning tx_hash, amount_wei::text as amount_wei",
      [address],
    );
    if (gone === undefined) throw new Refused("no-failed-claim");
    return `removed the failed claim of ${chips(gone.amount_wei)} chips, transaction ${gone.tx_hash}`;
  });

  postAction(app, ctx, {
    path: "/admin/chat/remove",
    body: z.object({ id: z.uuid(), message: z.coerce.number().int().positive().max(MAX_MESSAGE_ID) }),
    handle: async (req, { id, message }) => {
      const code = await perform(ctx, req, id, "chat-remove", async (tx) => {
        const [removed] = await tx.query<{ address: string }>(
          "update chat_messages set removed_at = now(), removed_by = $2 where id = $1 and removed_at is null returning address",
          [message, ctx.operator(req).toLowerCase()],
        );
        if (removed === undefined) throw new Refused("no-message");
        return { target: removed.address, detail: `message ${message}` };
      });
      return `/admin/chat?${code === null ? "done=chat-remove" : `refused=${code}`}`;
    },
  });
};

/** The contexts whose app has the gift page: the context itself does not say. */
const withGifts = new WeakSet<AdminContext>();

/** A form that does one thing to one player, with an id of its own. */
export const actionForm = (path: string, fields: Readonly<Record<string, string>>, button: string, inputs: Html | false = false): Html =>
  html`<form class="action" method="post" action="${path}"><input type="hidden" name="id" value="${randomUUID()}">${Object.entries(fields).map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`)}${inputs}<button>${button}</button></form>`;

const part = (text: string, form: Html): Html => html`<div><p>${text}</p>${form}</div>`;

async function supportState(db: Db, address: string): Promise<{ muted: boolean; failedClaim: boolean; signIns: number } | null> {
  try {
    const [row] = await db.query<{ muted: boolean; failed: boolean; sign_ins: number }>(
      `select exists (select 1 from chat_mutes where address = $1 and muted_until > now()) as muted,
              exists (select 1 from faucet_claims where address = $1 and failed_at is not null) as failed,
              (select count(*)::int from sessions where address = $1 and expires_at > now()) as sign_ins`,
      [address],
    );
    return row === undefined ? null : { muted: row.muted, failedClaim: row.failed, signIns: row.sign_ins };
  } catch {
    return null;
  }
}

async function forms(ctx: AdminContext, { address, excludedReason }: ProfilePlayer): Promise<Html> {
  const state = await supportState(ctx.db, address);
  if (state === null) return html`<p class="warn">This player's state could not be read from the database, so no action is offered.</p>`;
  const form = (name: string, button: string, inputs?: Html): Html => actionForm(`/admin/players/${name}`, { address }, button, inputs);

  const parts: Html[] = [];
  if (state.muted) parts.push(part("Ends the mute. Removed messages stay removed.", form("unmute", "Unmute")));
  else parts.push(part("Mutes this player in the chat for 24 hours and removes their messages, as a moderator's mute does. Open chat pages show it when they next load.", form("mute", "Mute for 24 hours")));
  if (state.signIns > 0) {
    parts.push(part(`Ends this player's web sign-ins (${state.signIns} now). It does not end play at a table: a seated player keeps their seat and their session key.`, form("sign-out", "End sign-ins")));
  }
  if (excludedReason === null) {
    const reason = html`<label>Reason<select name="reason"><option value="staff">staff</option><option value="self_excluded">self_excluded</option><option value="compliance">compliance</option></select></label>`;
    parts.push(part("Hides this player from the leaderboard, their public profile and the chat, and stops gifts (a staff account can still get them). It does not stop play, buy-ins or claims; blocking money needs a compliance flag on the chain (see the commands below).", form("exclude", "Exclude", reason)));
  } else if (excludedReason === "staff") {
    parts.push(part("Excluded: staff. This clears the exclusion.", form("include", "Clear the exclusion")));
  } else {
    const confirm = html`<label>Username<input type="text" name="username" autocomplete="off" required></label><label>Note<input type="text" name="note" maxlength="${MAX_NOTE}" autocomplete="off" required></label>`;
    parts.push(part(`Excluded: ${excludedReason}. Clearing it needs the player's username and a note, because this exclusion protects the player or follows a rule, and the log should say why it was lifted.`, form("include", "Clear the exclusion", confirm)));
  }
  if (state.failedClaim) {
    parts.push(part("The claim's transfer was mined and failed. This removes the failed claim so the player can claim again; the new claim is a new transfer.", form("claim-reset", "Allow a new claim")));
  }
  if (withGifts.has(ctx)) parts.push(html`<p>${link(`/admin/gift?to=${address}`, "Give chips")}</p>`);
  return html`${parts}`;
}

export const supportSection: ProfileSection = async (ctx, player, query) => {
  const body = ctx.actions === null ? html`<p class="muted">Actions are off until WEB_ORIGIN is set.</p>` : await forms(ctx, player);
  return html`<section><h2 id="support">Support</h2>${outcomeNote(query)}${body}</section>`;
};
