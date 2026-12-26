// A mute the bot sets on its own, after a flood or a third warning. The status is looked at first: restricting a banned
// person may lift the ban, and a longer mute is not shortened.
import type { Api } from "grammy";
import type { Logger } from "../bot/log";
import type { Clock } from "./clock";
import { attempt, describeError } from "./errors";
import { MUTED } from "./permissions";

/** "kept": a longer mute was left as it is. */
export type Muting = "done" | "failed" | "kept";

export interface MuteDeps {
  api: Api;
  groupId: number;
  clock: Clock;
  log: Logger;
}

export async function mute({ api, groupId, clock, log }: MuteDeps, userId: number, seconds: number): Promise<Muting> {
  const until = Math.floor(clock.now() / 1000) + seconds;
  let member;
  try {
    member = await api.getChatMember(groupId, userId);
  } catch (error) {
    log.warn(describeError(error), "the status of a person to be muted could not be read");
    return "failed";
  }
  if (member.status === "restricted" && !member.can_send_messages && (member.until_date === 0 || member.until_date > until)) return "kept";
  // What a restriction does to a person who is not in the group is not documented, so none is set.
  if (member.status === "kicked" || member.status === "left" || (member.status === "restricted" && !member.is_member)) return "failed";
  return (await attempt(log, "a person could not be muted", () => api.restrictChatMember(groupId, userId, MUTED, { until_date: until }))) ? "done" : "failed";
}
