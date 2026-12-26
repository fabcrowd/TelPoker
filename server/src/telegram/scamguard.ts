// A possible scam text is reported: the admins get a copy and one line. The message stays and the sender is not touched,
// since a pattern cannot tell a scam from talk about one. The admins decide.
import type { Api, Context } from "grammy";
import type { Logger } from "../bot/log";
import type { AdminLog } from "./adminlog";
import type { Directory } from "./admins";
import { safeName } from "./challenge";
import type { Clock } from "./clock";
import { attempt } from "./errors";
import { isScam } from "./scam";

const PERSON_GAP_MS = 10 * 60_000;
const MAX_KEPT = 5_000;

export type OnScam = (sender: NonNullable<Context["from"]>, messageId: number, text: string, botUsername: string) => Promise<void>;

export interface ScamGuardDeps {
  groupId: number;
  adminChatId: number | null;
  api: Api;
  adminLog: AdminLog;
  directory: Directory;
  clock: Clock;
  log: Logger;
}

export function createScamGuard({ groupId, adminChatId, api, adminLog, directory, clock, log }: ScamGuardDeps): OnScam {
  /** Messages already reported, so that no edit reports one again. */
  const messages = new Set<number>();
  /** When each person was last reported. */
  const people = new Map<number, number>();

  return async (sender, messageId, text, botUsername) => {
    if (adminChatId === null || messages.has(messageId) || clock.now() - (people.get(sender.id) ?? -PERSON_GAP_MS) < PERSON_GAP_MS) return;
    const staff = (await directory.people(groupId)) ?? [];
    const names = [...staff.map((admin) => admin.username ?? ""), botUsername].map((name) => name.toLowerCase());
    if (!isScam(text, new Set(names))) return;
    if (messages.size >= MAX_KEPT) messages.clear();
    messages.add(messageId);
    if (people.size >= MAX_KEPT) people.clear();
    people.set(sender.id, clock.now());
    // The copy and the line.
    if (!(await adminLog.take(2))) return;
    const copied = await attempt(log, "a scam could not be copied", () => api.copyMessage(adminChatId, groupId, messageId));
    const failed = copied ? "" : " The copy could not be made.";
    await adminLog.say(`Possible scam text from ${safeName(sender.first_name)} (${sender.id}). Nothing was done. Reply /del or /ban in the group, or /ban ${sender.id}.${failed}`);
  };
}
