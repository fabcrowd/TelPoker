// The join check, by button taps inside Telegram. It works on join requests only, so the group needs "Approve new members"
// switched on: a person who is not approved is not in the group, and the check itself never restricts, lifts, bans or unbans
// anybody (only a person on the CAS list of spammers is banned, casguard.ts). In a raid (raid.ts) a request is declined
// without a question. The question is asked in private. A right tap approves; a wrong tap or 4 minutes without one declines,
// and three such failures within 24 hours decline the next requests at once. When the question cannot be delivered the
// request is left for the admins.
//
// Restarts: questions, timers and failures live in memory. A request that is pending when the process restarts gets no
// automatic decline any more. Its buttons still work: a right tap in time approves, a late tap declines. Without a tap it
// waits in the group's "Join requests" list for an admin.
//
// Without approval there is NO check: whoever joins is in. The bot only says so, once per run, in its log and to the admins.
import { GrammyError, InlineKeyboard, type Api, type Composer, type Context } from "grammy";
import type { Logger } from "../bot/log";
import type { Directory } from "./admins";
import type { CasGuard } from "./casguard";
import { JOIN_TEXT, TIME_LIMIT_SECONDS, type Challenge } from "./challenge";
import type { Clock } from "./clock";
import { attempt, describeError } from "./errors";
import type { Lookalikes } from "./lookalike";
import type { Raid } from "./raid";
import { createStrikes } from "./strikes";

const REMEMBER_MS = 24 * 3_600_000;
const MAX_REMEMBERED = 5_000;
const APPROVAL_OFF = 'The group does not ask for approval, so the join check is off. Switch on "Approve new members".';

export interface JoinDeps {
  groupId: number;
  /** Told when the group lets people in without approval. */
  adminChatId: number | null;
  api: Api;
  challenge: Challenge;
  directory: Directory;
  guard: CasGuard;
  raid: Raid;
  lookalikes: Lookalikes;
  /** Takes over work the update loop does not wait for. */
  detach: (work: Promise<void>) => void;
  clock: Clock;
  log: Logger;
}

interface Question {
  userId: number;
  expiry: number;
  /** The question's message, in the private chat. */
  prompt: { chatId: number; messageId: number };
}

/** A question not yet answered. `cancel` stops its timer. */
type Waiting = Question & { cancel: () => void };

type Outcome = "pass" | "wrong" | "late";

type MemberState = NonNullable<Context["chatMember"]>["new_chat_member"];

export const inChat = (m: MemberState): boolean => m.status === "member" || m.status === "administrator" || m.status === "creator" || (m.status === "restricted" && m.is_member);

/**
 * Takes back a person's open question or running check and declines their request, so that no tap approves them and no
 * question follows. The decline is tried also when no question is known, since a restart forgets them. For whoever bans.
 */
export type Withdraw = (userId: number) => Promise<void>;

export function registerJoin(bot: Composer<Context>, { groupId, adminChatId, api, challenge, directory, guard, raid, lookalikes, detach, clock, log }: JoinDeps): Withdraw {
  const pending = new Map<number, Waiting>();
  /** Each person's latest question, so that no other one of theirs can be answered. Unknown after a restart. */
  const latest = new Map<number, { expiry: number; open: boolean; at: number }>();
  const strikes = createStrikes(clock);
  /** People whose request is being checked against CAS or whose question is on its way. Gone once a newer request, a join or a ban has taken over. */
  const checking = new Map<number, object>();
  let toldApprovalOff = false;

  const remember = (q: Question, open: boolean): void => {
    const now = clock.now();
    latest.delete(q.userId);
    for (const [userId, entry] of latest) {
      if (now - entry.at < REMEMBER_MS && latest.size < MAX_REMEMBERED) break;
      latest.delete(userId);
    }
    latest.set(q.userId, { expiry: q.expiry, open, at: now });
  };

  /** Takes a person's question out of play: no timer fires for it and no button of it works. */
  const close = (userId: number): Waiting | undefined => {
    const waiting = pending.get(userId);
    waiting?.cancel();
    pending.delete(userId);
    if (waiting) remember(waiting, false);
    return waiting;
  };

  const closePrompt = async ({ prompt }: Question, text: string, keyboard?: InlineKeyboard): Promise<void> => {
    await attempt(log, "a question could not be closed", () => api.editMessageText(prompt.chatId, prompt.messageId, text, keyboard ? { reply_markup: keyboard } : {}));
  };

  /** Marks the question answered. Done before the first await, so that a timer cannot act on it meanwhile. */
  const claim = (q: Question): void => {
    if (pending.get(q.userId)?.expiry === q.expiry) close(q.userId);
    remember(q, false);
  };

  const finish = async (q: Question, outcome: Outcome, botUsername?: string): Promise<void> => {
    claim(q);
    if (outcome === "pass") {
      const approved = await attempt(log, "a join request could not be approved", () => api.approveChatJoinRequest(groupId, q.userId));
      // Telegram lets the bot write to them only after they press Start, so the new member is shown how.
      if (approved) await closePrompt(q, JOIN_TEXT.start, new InlineKeyboard().url(JOIN_TEXT.startButton, `https://t.me/${botUsername}?start=welcome`));
      else await closePrompt(q, JOIN_TEXT.gone);
      return;
    }
    let gone = false;
    try {
      await api.declineChatJoinRequest(groupId, q.userId);
    } catch (error) {
      // An admin has already dealt with the request: nobody failed anything.
      gone = outcome === "late" && error instanceof GrammyError && error.error_code === 400;
      log.warn(describeError(error), "a join request could not be declined");
    }
    if (!gone) strikes.add(q.userId);
    await closePrompt(q, gone ? JOIN_TEXT.gone : JOIN_TEXT[outcome]);
  };

  const hold = (q: Question): void => {
    close(q.userId);
    const cancel = clock.setTimeout(
      () => finish(q, "late").catch((error: unknown) => log.error(describeError(error), "a join timer failed")),
      q.expiry * 1000 - clock.now(),
    );
    pending.set(q.userId, { ...q, cancel });
    remember(q, true);
  };

  const keyboard = (buttons: { label: string; data: string }[]): InlineKeyboard => {
    const rows = new InlineKeyboard();
    buttons.forEach((b, i) => {
      if (i === buttons.length / 2) rows.row();
      rows.text(b.label, b.data);
    });
    return rows;
  };

  const ask = async (userId: number, privateChatId: number, wanted: () => boolean = () => true): Promise<void> => {
    const expiry = Math.floor(clock.now() / 1000) + TIME_LIMIT_SECONDS;
    const { target, buttons } = challenge.question(groupId, userId, expiry);
    // When the question cannot be delivered the request is left for the admins.
    let messageId: number | null = null;
    await attempt(log, "a join question could not be sent", async () => {
      messageId = (await api.sendMessage(privateChatId, JOIN_TEXT.request(target.name), { reply_markup: keyboard(buttons) })).message_id;
    });
    if (messageId === null) return;
    const question: Question = { userId, expiry, prompt: { chatId: privateChatId, messageId } };
    if (wanted()) return hold(question);
    // Taken back while it was on its way. A newer question of theirs stays the one that counts.
    if (!pending.has(userId)) remember(question, false);
    await closePrompt(question, JOIN_TEXT.gone);
  };

  bot.on("chat_join_request", async (ctx) => {
    const request = ctx.chatJoinRequest;
    const userId = request.from.id;
    if (request.chat.id !== groupId) return;
    close(userId);
    checking.delete(userId);
    detach(lookalikes(request.from, ctx.me, "asks to join").catch((error: unknown) => log.error(describeError(error), "a name could not be checked")));
    // Every person counts towards a raid, also one who is turned away for another reason.
    const raided = await raid.request(userId);
    if (raided || strikes.blocked(userId)) {
      await attempt(log, "a join request could not be declined", () => api.declineChatJoinRequest(groupId, userId));
      return;
    }
    if (!guard.on) return ask(userId, request.user_chat_id);
    const mine = {};
    checking.set(userId, mine);
    const screen = async (): Promise<void> => {
      let listed = false;
      try {
        listed = await guard.listed(userId);
      } catch (error) {
        // The question is never skipped because of the list.
        log.error(describeError(error), "a join request could not be checked");
      }
      const current = (): boolean => checking.get(userId) === mine;
      if (!current()) return;
      if (listed) {
        checking.delete(userId);
        await guard.turnAway(request.from);
        return;
      }
      await ask(userId, request.user_chat_id, current);
      if (current()) checking.delete(userId);
    };
    detach(screen().catch((error: unknown) => log.error(describeError(error), "a join request could not be handled")));
  });

  bot.on("chat_member", async (ctx) => {
    const { old_chat_member: before, new_chat_member: after, from, via_join_request, invite_link } = ctx.chatMember;
    if (ctx.chatMember.chat.id !== groupId || inChat(before) || !inChat(after)) return;
    const user = after.user;

    checking.delete(user.id);
    detach(lookalikes(user, ctx.me, "has joined").catch((error: unknown) => log.error(describeError(error), "a name could not be checked")));
    // Let in while their request's question was still open: an admin did it.
    const request = close(user.id);
    if (request) return closePrompt(request, JOIN_TEXT.gone);

    // A plain join shows that approval is off. Not one: an approved request, an admin's or a bot's addition, a bot.
    if (toldApprovalOff || user.is_bot || via_join_request || invite_link?.creates_join_request) return;
    if (after.status === "administrator" || after.status === "creator") return;
    // Among those who add others as a bot: this one, and an anonymous admin.
    if (from.id !== user.id && (from.is_bot || (await directory.admins(groupId))?.has(from.id))) return;
    if (toldApprovalOff) return;
    toldApprovalOff = true;
    log.warn({}, APPROVAL_OFF);
    if (adminChatId !== null) await attempt(log, "the admins could not be told", () => api.sendMessage(adminChatId, APPROVAL_OFF));
  });

  bot.callbackQuery(/^j\./, async (ctx) => {
    const userId = ctx.from.id;
    const tap = challenge.read(ctx.callbackQuery.data, userId);
    const message = ctx.callbackQuery.message;
    if (tap === null || tap.chatId !== groupId || message === undefined) {
      await ctx.answerCallbackQuery({ text: JOIN_TEXT.notYours, show_alert: true });
      return;
    }
    const last = latest.get(userId);
    if (last !== undefined && (!last.open || last.expiry !== tap.expiry)) {
      await ctx.answerCallbackQuery({ text: JOIN_TEXT.gone });
      return;
    }
    const question: Question = { userId, expiry: tap.expiry, prompt: { chatId: message.chat.id, messageId: message.message_id } };
    const outcome: Outcome = clock.now() >= tap.expiry * 1000 ? "late" : tap.right ? "pass" : "wrong";
    claim(question);
    await attempt(log, "a tap could not be answered", () => ctx.answerCallbackQuery({ text: outcome === "pass" ? JOIN_TEXT.welcome : JOIN_TEXT[outcome] }));
    await finish(question, outcome, ctx.me.username);
  });

  return async (userId) => {
    const checked = checking.delete(userId);
    const waiting = close(userId);
    try {
      await api.declineChatJoinRequest(groupId, userId);
    } catch (error) {
      // For a person who is not known to be asking, "there is no such request" is the usual answer.
      const none = !checked && waiting === undefined && error instanceof GrammyError && error.error_code === 400;
      if (!none) log.warn(describeError(error), "a join request could not be declined");
    }
    if (waiting) await closePrompt(waiting, JOIN_TEXT.gone);
  };
}
