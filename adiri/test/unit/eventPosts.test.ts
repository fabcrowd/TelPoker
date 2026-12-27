import { describe, expect, it } from "vitest";
import { astrayPosts, judgePost, offsetText,type BotPost, type ExpectedPost } from "../../src/table/browser/eventPosts.js";

const START = Date.UTC(2027, 0, 16, 1, 0);
const MIN = 60_000;
const wanted: ExpectedPost = { name: "one hour before", text: /^Table 1 opens in 1 hour, at .+\(01:00 UTC\)/, url: "http://web/table/11", label: "See Table 1", dueMs: START - 60 * MIN };
const post = (late: number, extra: Partial<BotPost> = {}): BotPost => ({
  text: "Table 1 opens in 1 hour, at 8:00 PM ET (01:00 UTC). Practice.", button: { text: "See Table 1", url: "http://web/table/11" }, atMs: START - 60 * MIN + late, ...extra,
});

describe("judging the bot's posts", () => {
  it("passes exactly one post within a minute of its moment, and says how late it was", () => {
    expect(judgePost([post(12_300)], wanted)).toEqual({ ok: true, detail: "1 post, 12.3 s after its moment" });
  });

  it.each([
    ["none", [], "0 posts"],
    ["two", [post(1_000), post(2_000)], "2 posts"],
    ["late", [post(60_100)], "60.1 s after"],
    ["early", [post(-2_000)], "2.0 s before"],
    ["another button", [post(1_000, { button: { text: "See Table 9", url: "http://web/table/9" } })], "button"],
    ["no button", [post(1_000, { button: undefined })], "button"],
  ])("fails %s", (_what, posts, said) => {
    const verdict = judgePost(posts, wanted);
    expect(verdict.ok).toBe(false);
    expect(verdict.detail).toContain(said);
  });

  it("counts the posts that went anywhere but the served group", () => {
    expect(astrayPosts([post(0, { group: true }), post(0, { group: true })])).toBe(0);
    // A post that does not say where it went is not taken to be in the group.
    expect(astrayPosts([post(0, { group: true }), post(0, { group: false }), post(0)])).toBe(2);
  });

  it("writes a post's offset to the start", () => {
    expect(offsetText(START - 60 * MIN + 12_300, START)).toBe("-59:47.7");
    expect(offsetText(START + 10 * MIN + 5_000, START)).toBe("+10:05.0");
  });
});
