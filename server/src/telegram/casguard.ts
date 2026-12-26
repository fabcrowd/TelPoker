// What happens to a person on the CAS list. A join request is declined and banned before any question. A member is banned
// and their messages go with them. Never an admin, the creator or a bot, and never a person an admin has unbanned.
import type { Api, Composer, Context } from "grammy";
import type { Logger } from "../bot/log";
import type { AdminLog } from "./adminlog";
import type { Directory } from "./admins";
import type { Cas } from "./cas";
import { safeName } from "./challenge";
import type { Clock } from "./clock";
import { attempt, describeError } from "./errors";

const MAX_PEOPLE = 10_000;

type User = NonNullable<Context["from"]>;

export interface CasGuard {
  /** False: nothing is checked, so nobody has to wait for an answer. */
  on: boolean;
  /** Whether this person is on the list and not exempt. False also without an answer. Never rejects. */
  listed(userId: number): Promise<boolean>;
  /** Declines and bans a listed person who asked to join. */
  turnAway(user: User): Promise<void>;
  /** Checks a member and bans them if listed. True: they are listed and must not be welcomed. Null: no answer. */
  judge(user: User): Promise<boolean | null>;
  /** An admin has unbanned them: not banned by the list again while the process runs. */
  exempt(userId: number): void;
}

export interface CasGuardDeps {
  groupId: number;
  api: Api;
  /** Null without a key. */
  cas: Cas | null;
  allowed: readonly number[];
  adminLog: AdminLog;
  /** Takes back a join question or check of a person who is being banned (join.ts). */
  withdraw: (userId: number) => Promise<void>;
  log: Logger;
}

export function createCasGuard({ groupId, api, cas, allowed, adminLog, withdraw, log }: CasGuardDeps): CasGuard {
  const unbanned = new Set<number>();
  const judging = new Map<number, Promise<boolean | null>>();
  const named = (user: User): string => `${safeName(user.first_name)} (${user.id})`;

  const answer = async (userId: number): Promise<boolean | null> => {
    if (cas === null || unbanned.has(userId) || allowed.includes(userId)) return false;
    const found = await cas.listed(userId);
    // An /unban may have come while CAS was asked.
    return unbanned.has(userId) ? false : found;
  };
  const listed = async (userId: number): Promise<boolean> => (await answer(userId)) === true;

  /** `request` says what became of their join request, when there was one. */
  const ban = async (user: User, request = ""): Promise<void> => {
    const banned = await attempt(log, "a listed person could not be banned", () => api.banChatMember(groupId, user.id, { revoke_messages: true }));
    await adminLog.tell(
      `${named(user)} is on the CAS list of spammers. ${request}${banned ? `They are banned. To undo: /unban ${user.id}` : "They could not be banned. Please look."}`,
    );
  };

  const check = async (user: User): Promise<boolean | null> => {
    const found = await answer(user.id);
    if (found !== true) return found;
    let status: string;
    try {
      status = (await api.getChatMember(groupId, user.id)).status;
    } catch (error) {
      log.warn(describeError(error), "a listed person's status could not be read");
      await adminLog.tell(`${named(user)} is on the CAS list of spammers, but could not be banned: their status cannot be read. Please look.`);
      return true;
    }
    if (status === "creator" || status === "administrator") return false;
    await withdraw(user.id);
    if (status !== "kicked") await ban(user);
    return true;
  };

  return {
    on: cas !== null,
    listed,
    async turnAway(user) {
      const declined = await attempt(log, "a join request could not be declined", () => api.declineChatJoinRequest(groupId, user.id));
      await ban(user, declined ? "Their join request was declined. " : "Their join request could not be declined. ");
    },
    judge(user) {
      if (cas === null || user.is_bot) return Promise.resolve(false);
      // A join and a first message can arrive together: one check, one ban.
      let running = judging.get(user.id);
      if (running === undefined) {
        running = check(user).finally(() => void judging.delete(user.id));
        judging.set(user.id, running);
      }
      return running;
    },
    exempt(userId) {
      if (unbanned.size >= MAX_PEOPLE) unbanned.clear();
      unbanned.add(userId);
    },
  };
}

const RETRY_MS = 10 * 60_000;

export interface FirstMessageDeps {
  groupId: number;
  guard: CasGuard;
  directory: Directory;
  detach: (work: Promise<void>) => void;
  clock: Clock;
  log: Logger;
}

/**
 * Checks each other person once per process, at their first message. A check without an answer is tried again at a later
 * message, not more often than every 10 minutes. Register before the rules: it holds nothing up.
 */
export function registerFirstMessageCheck(bot: Composer<Context>, { groupId, guard, directory, detach, clock, log }: FirstMessageDeps): void {
  const seen = new Set<number>();
  const tried = new Map<number, number>();

  bot.on("message", async (ctx, next) => {
    const { chat, from, sender_chat } = ctx.message;
    if (guard.on && chat.id === groupId && !sender_chat && !from.is_bot && !seen.has(from.id) && clock.now() - (tried.get(from.id) ?? -RETRY_MS) >= RETRY_MS) {
      if (tried.size >= MAX_PEOPLE) tried.clear();
      tried.set(from.id, clock.now());
      detach(
        (async () => {
          const admins = await directory.admins(groupId);
          if (admins === null || admins.has(from.id) || (await guard.judge(from)) === null) return;
          if (seen.size >= MAX_PEOPLE) seen.clear();
          seen.add(from.id);
          tried.delete(from.id);
        })().catch((error: unknown) => log.error(describeError(error), "a member could not be checked")),
      );
    }
    await next();
  });
}
