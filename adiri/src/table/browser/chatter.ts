import type { Page } from "@playwright/test";
import { CHAT_MAX_LENGTH } from "@telcoinpoker/shared";

/** One player writes this often; the server allows five messages in 15 s. */
const EVERY_MS = 4_000;
const TEXT = "nice hand everyone, good luck";
/** As long as the server takes: every other message, so the layout check also sees a phone's chat line with more than it can hold. */
export const LONG_TEXT = "that river card was unbelievable, well played all of you ".repeat(4).slice(0, CHAT_MAX_LENGTH);

/** The seated players take turns writing in the chat, so that the layout check measures speech bubbles at their seats while hands are played. */
export class Chatter {
  #next = 0;
  #at = 0;
  #sent = 0;
  /** How many times the writer's page had a bubble at the writer's own seat. */
  seen = 0;
  #long = 0;

  constructor(private readonly pages: readonly Page[]) {}

  async step(now: number = Date.now()): Promise<void> {
    const page = this.pages[this.#next % this.pages.length];
    if (now < this.#at || page === undefined) return;
    this.#at = now + EVERY_MS;
    this.#next += 1;
    const long = this.#next % 2 === 1;
    try {
      const status = await page.evaluate(async (text) => (await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) })).status, long ? LONG_TEXT : TEXT);
      if (status >= 300) return;
      this.#sent += 1;
      if (long) this.#long += 1;
      const seat = await page.locator('[data-testid^="seat-"][data-mine="true"]').first().getAttribute("data-testid", { timeout: 1_500 });
      await page.getByTestId(`${seat}-speech`).waitFor({ state: "attached", timeout: 1_500 });
      this.seen += 1;
    } catch {
      // A page that is loading or closing says nothing this time; the run fails when no bubble was ever seen.
    }
  }

  report(): string {
    return `Chat: ${this.#sent} messages written by seated players (${this.#long} of them ${[...LONG_TEXT].length} characters long), a bubble at a seat seen ${this.seen} times`;
  }
}
