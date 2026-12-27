// Posts the week's leaderboard in the group every Monday at 18:00 UTC (timing and retries: schedule.ts). House bots are left
// out. The leaderboard holds only players who agreed to be listed.
import type { Api } from "grammy";
import type { Logger } from "../bot/log";
import type { SiteApi } from "./api";
import type { Clock } from "./clock";
import type { PostRecord } from "./limits";
import { weeklyText } from "./render";
import { startScheduledPost } from "./schedule";
import { SITE_PATHS } from "./sitePaths";

const DAY_MS = 24 * 60 * 60_000;
const WEEK_MS = 7 * DAY_MS;
const POST_HOUR_UTC = 18;
const MONDAY = 1;
const LISTED = 5;
/** With fewer people than this there is no post. */
const MIN_PEOPLE = 3;

export interface WeeklyDeps {
  api: Api;
  site: Pick<SiteApi, "weekLeaders">;
  groupId: number;
  webOrigin: string;
  clock: Clock;
  log: Logger;
  record?: PostRecord;
}

/** The first Monday 18:00 UTC later than `now`. */
export function nextPostAt(now: number): number {
  const day = new Date(now);
  const at = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + ((MONDAY + 7 - day.getUTCDay()) % 7), POST_HOUR_UTC);
  return at > now ? at : at + WEEK_MS;
}

/** Starts waiting for the next Monday. Returns what stops it. */
export function startWeeklyLeaderboard({ api, site, groupId, webOrigin, clock, log, record }: WeeklyDeps): () => void {
  return startScheduledPost({
    record,
    api,
    groupId,
    clock,
    log,
    what: "the weekly leaderboard",
    nextAt: nextPostAt,
    compose: async () => {
      const people = (await site.weekLeaders()).filter((l) => !l.bot);
      // Only winners are named: nobody is put in front of the group for a loss or for 0 chips.
      const winners = people.filter((l) => BigInt(l.netWei) > 0n).slice(0, LISTED);
      if (people.length < MIN_PEOPLE || winners.length === 0) return null;
      return { text: weeklyText(winners), button: "Leaderboard", url: `${webOrigin}${SITE_PATHS.leaderboard}` };
    },
  });
}
