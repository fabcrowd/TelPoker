// The cap on what the bot sends to the admins' chat on its own.
import type { Api } from "grammy";
import { describe, expect, it } from "vitest";
import { createLogger } from "../../src/bot/log";
import { createAdminLog } from "../../src/telegram/adminlog";
import { ADMIN_CHAT, FakeClock } from "./harness";

describe("automatic lines", () => {
  it("are never more than 21 in any 60 seconds, the held-back line included", async () => {
    const clock = new FakeClock();
    const sent: { at: number; text: string }[] = [];
    const api = { sendMessage: async (_chat: number, text: string) => void sent.push({ at: clock.now(), text }) } as unknown as Api;
    const adminLog = createAdminLog(api, ADMIN_CHAT, clock, createLogger(() => {}));
    // Twenty spread over a minute, then a flood that goes on for two more.
    for (let i = 0; i < 20; i++) {
      await adminLog.tell("x");
      await clock.advance(3_000);
    }
    for (let i = 0; i < 1_200; i++) {
      await adminLog.tell("x");
      await clock.advance(100);
    }
    const most = Math.max(...sent.map(({ at }) => sent.filter((s) => s.at >= at && s.at - at < 60_000).length));
    expect(most).toBeLessThanOrEqual(21);
    const held = sent.filter((s) => s.text.includes("held back"));
    expect(held.length).toBeGreaterThan(0);
    for (const [i, line] of held.entries()) if (i > 0) expect(line.at - held[i - 1]!.at).toBeGreaterThanOrEqual(60_000);
  });
});
