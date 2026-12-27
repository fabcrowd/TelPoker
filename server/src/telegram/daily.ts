// Posts the last 24 hours in the group every day at 01:00 UTC (timing and retries: schedule.ts): numbers only, no name. A day
// on which no person played gets no post.
import type { Api } from "grammy";
import type { Logger } from "../bot/log";
import type { SiteApi } from "./api";
import type { Clock } from "./clock";
import type { PostRecord } from "./limits";
import { dailyText } from "./render";
import { startScheduledPost } from "./schedule";
import { SITE_PATHS } from "./sitePaths";
import { PLAY_NOW } from "./texts";

const DAY_MS = 24 * 60 * 60_000;
const POST_HOUR_UTC = 1;

export interface DailyDeps {
  api: Api;
  site: Pick<SiteApi, "recap">;
  groupId: number;
  webOrigin: string;
  clock: Clock;
  log: Logger;
  record?: PostRecord;
}

/** The first 01:00 UTC later than `now`. */
export function nextRecapAt(now: number): number {
  const day = new Date(now);
  const at = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), POST_HOUR_UTC);
  return at > now ? at : at + DAY_MS;
}

/** Starts waiting for the next 01:00. Returns what stops it. */
export function startDailyRecap({ api, site, groupId, webOrigin, clock, log, record }: DailyDeps): () => void {
  return startScheduledPost({
    record,
    api,
    groupId,
    clock,
    log,
    what: "the daily recap",
    nextAt: nextRecapAt,
    compose: async () => {
      const recap = await site.recap();
      if (recap.hands === 0) return null;
      return { text: dailyText(recap), button: PLAY_NOW, url: `${webOrigin}${SITE_PATHS.home}` };
    },
  });
}
