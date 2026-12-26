// Scammers take an admin's name, the bot's, or call themselves support, and write to members first. The admins are told;
// nothing is done to the person, since a name alone proves nothing.
import type { Context } from "grammy";
import type { AdminLog } from "./adminlog";
import type { Directory } from "./admins";
import { safeName } from "./challenge";
import { fold } from "./fold";

const STAFF = /admin(?:s|istrator)?\b|support|moderator/;
const MAX_PEOPLE = 5_000;

const fullName = (user: { first_name: string; last_name?: string }): string => `${user.first_name} ${user.last_name ?? ""}`;
const key = (user: { first_name: string; last_name?: string }): string =>
  fold(fullName(user))
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Looks at a person who asks to join or has joined. */
export type Lookalikes = (user: NonNullable<Context["from"]>, me: Context["me"], what: "asks to join" | "has joined") => Promise<void>;

export function createLookalikes(groupId: number, directory: Directory, adminLog: AdminLog): Lookalikes {
  const told = new Set<number>();

  return async (user, me, what) => {
    if (user.is_bot || told.has(user.id)) return;
    const staff = (await directory.people(groupId)) ?? [];
    if (staff.some((admin) => admin.id === user.id)) return;
    const name = key(user);
    if (!STAFF.test(name) && !(name !== "" && [...staff, me].some((other) => key(other) === name))) return;
    if (told.has(user.id)) return;
    if (told.size >= MAX_PEOPLE) told.clear();
    told.add(user.id);
    await adminLog.tell(`Look-alike: ${safeName(fullName(user))} (${user.id}) ${what}. The name passes for an admin, this bot or staff. Nothing was done.`);
  };
}
