// The server's time for the countdowns: a phone's clock can be minutes wrong. The time is the Date of a response from this
// page's own origin (another origin's Date cannot be read by a script), plus the time a cache held it.

/** A difference this small is the Date header's own whole seconds, so the device's clock stands. */
const CLOCK_NOISE_MS = 1_000;

let offsetMs = 0;

export const serverNow = (): number => Date.now() + offsetMs;

/** Never rejects: without a readable date the last answer stands. */
export async function syncClock(request: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init)): Promise<void> {
  try {
    const sent = Date.now();
    const response = await request("/robots.txt", { method: "HEAD", cache: "no-store" });
    const got = Date.now();
    const date = Date.parse(response.headers.get("date") ?? "");
    if (Number.isNaN(date)) return;
    const age = Number(response.headers.get("age") ?? 0) || 0;
    // The header is cut to whole seconds: its middle is the best guess.
    const offset = date + age * 1000 + 500 - (sent + got) / 2;
    offsetMs = Math.abs(offset) > CLOCK_NOISE_MS ? offset : 0;
  } catch {
    // Offline: the next look at the page asks again.
  }
}
