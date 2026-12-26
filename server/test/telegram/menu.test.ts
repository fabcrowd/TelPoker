// The whole button menu as a person walks it, and the "All topics" button.
import { describe, expect, it } from "vitest";
import { ANSWERS, TOPICS } from "../../src/telegram/answers";
import { escapeHtml } from "../../src/telegram/html";
import { TOPICS_TEXT } from "../../src/telegram/texts";
import { BOT_USER, buttons, groupChat, harness, MEMBER, message, tap, WEB } from "./harness";

const GAP_MS = 1_000;
const data = (payload: Record<string, any>) => buttons(payload).map((b) => b.callback_data ?? b.url);

describe("the menu in a private chat", () => {
  it.each(TOPICS)("walks every question of $id and back with All topics", async (topic) => {
    const h = harness();
    await h.send(message("/start"));
    expect(data(h.last())).toEqual(TOPICS.map((t) => `t:${t.id}`));
    const press = async (button: string): Promise<Record<string, any>> => {
      const before = h.of("editMessageText").length;
      await h.clock.advance(GAP_MS);
      await h.send(tap(button));
      expect(h.of("editMessageText"), button).toHaveLength(before + 1);
      return h.of("editMessageText").at(-1)!;
    };
    const mine = ANSWERS.filter((a) => a.topic === topic.id);
    for (const a of mine) {
      const list = await press(`t:${topic.id}`);
      expect(list.text).toContain(`<b>${escapeHtml(topic.title)}</b>`);
      expect(data(list)).toEqual([...mine.map((q) => `a:${q.id}`), "m"]);

      const shown = await press(`a:${a.id}`);
      expect(shown.text).toContain(`<b>${escapeHtml(a.question)}</b>\n${escapeHtml(a.text)}`);
      expect(data(shown)).toEqual([`${WEB}${a.path}`, "m"]);

      const all = await press("m");
      expect(all.text).toBe(TOPICS_TEXT);
      expect(data(all)).toEqual(TOPICS.map((t) => `t:${t.id}`));
    }
    // From a topic's list too.
    await press(`t:${topic.id}`);
    expect((await press("m")).text).toBe(TOPICS_TEXT);
  });
});

describe("All topics under an old message in the group", () => {
  it("opens the private chat at the topic list, also right after another tap", async () => {
    // A person the bot cannot write to yet.
    let started = false;
    const h = harness({ answer: (method, payload) => (!started && method === "sendMessage" && payload.chat_id > 0 ? { ok: false, error_code: 403, description: "Forbidden" } : undefined) });
    await h.send(tap(`t:${TOPICS[0].id}`, MEMBER, groupChat()));
    await h.clock.advance(GAP_MS);
    await h.send(tap("m", MEMBER, groupChat()));
    expect(h.of("answerCallbackQuery").at(-1)).toEqual({ callback_query_id: "cb", url: `https://t.me/${BOT_USER.username}?start=menu` });
    started = true;
    await h.clock.advance(GAP_MS);
    await h.send(message("/start menu"));
    expect(data(h.last())).toEqual(TOPICS.map((t) => `t:${t.id}`));
  });
});
