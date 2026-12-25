import { test, type APIRequestContext } from "@playwright/test";
import { API_ORIGIN } from "./ports";

/** The test server takes 300 requests a minute from one address, and the whole suite comes from one. */
export const LIMIT_PROBE = `${API_ORIGIN}/api/leaderboard`;
// A rendered page's own API calls carry the browser's address, ::1, in x-forwarded-for, and the API believes a loopback
// proxy: they are counted apart from the calls made here, so a probe has to name that address to see their limit.
export const RENDER_ADDRESS = { "x-forwarded-for": "::1" };

/** More than the pages of one test ask for. */
const ROOM_FOR_A_TEST = 60;
const LIMITED = 429;
/** The limit's whole window, waited for when the answer does not say how much of it is left. */
const WINDOW_SECONDS = 60;

/** Waits for the limit's next window when this one has too little left for the pages of one more test. */
export async function roomUnderLimit(request: APIRequestContext): Promise<void> {
  const probe = await request.get(LIMIT_PROBE, { headers: RENDER_ADDRESS });
  const headers = probe.headers();
  if (probe.status() !== LIMITED && Number(headers["x-ratelimit-remaining"]) >= ROOM_FOR_A_TEST) return;
  const reset = Number.parseFloat(headers["x-ratelimit-reset"] ?? "");
  const waitMs = ((Number.isFinite(reset) ? reset : WINDOW_SECONDS) + 1) * 1000;
  test.setTimeout(test.info().timeout + waitMs);
  await new Promise((resolve) => setTimeout(resolve, waitMs));
}
