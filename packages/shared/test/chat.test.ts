import { describe, expect, it } from "vitest";
import { CHAT_MAX_LENGTH, checkChatText, holdsSeat } from "../src/api/chat";

describe("holdsSeat", () => {
  const state = { seats: [{ username: "seated" }], holds: [{ username: "held" }], pending: [{ kind: "buyIn", username: "buying" }, { kind: "leave", username: "gone" }] } as unknown as Parameters<typeof holdsSeat>[0];
  it.each([["seated", true], ["held", true], ["buying", true], ["gone", false], ["watcher", false]])("%s: %s", (name, holds) => {
    expect(holdsSeat(state, name)).toBe(holds);
  });
});

const EMPTY = { ok: false, reason: "empty", message: "Write something first." };
const TOO_LONG = { ok: false, reason: "too-long", message: "Keep it to 200 characters." };
const LINK = { ok: false, reason: "link", message: "Links are not allowed in the chat." };
const sent = (text: string) => ({ ok: true, text });

describe("checkChatText", () => {
  it("trims and collapses whitespace, newlines and control characters", () => {
    expect(checkChatText("  nice \r\n\n\t hand \u0000 all  ")).toEqual(sent("nice hand all"));
  });

  it("strips bidi and zero-width characters", () => {
    expect(checkChatText("\u202Ea\u200Bb\u2066c\u2069\uFEFFd\u200E")).toEqual(sent("abcd"));
  });

  it("keeps emoji joined with U+200D", () => {
    expect(checkChatText("\u2764\uFE0F")).toEqual(sent("\u2764\uFE0F"));
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    expect(checkChatText(`gg ${family}`)).toEqual(sent(`gg ${family}`));
  });

  it.each([
    ["nothing", ""],
    ["whitespace", " \n\t "],
    ["zero-width and bidi only", "\u200B\u202E\u2066"],
    ["joiners only", "\u200D\u200D"],
    ["combining marks only", "\u0301\u0301"],
  ])("refuses %s", (_name, raw) => {
    expect(checkChatText(raw)).toEqual(EMPTY);
  });

  // U+3164 and U+115F are letters by category and draw nothing.
  it.each([
    ["the Hangul filler", "\u3164"],
    ["the Hangul choseong filler", "\u115F"],
    ["the braille blank", "\u2800\u2800"],
  ])("refuses a message of only %s", (_name, raw) => {
    expect(checkChatText(raw)).toEqual(EMPTY);
  });

  it("counts code points: 200 pass, 201 do not", () => {
    expect(CHAT_MAX_LENGTH).toBe(200);
    for (const unit of ["a", "\u{1F600}"]) {
      expect(checkChatText(unit.repeat(200))).toEqual(sent(unit.repeat(200)));
      expect(checkChatText(unit.repeat(201))).toEqual(TOO_LONG);
    }
  });

  it("limits the marks stacked on one letter to three", () => {
    const acute = "\u0301";
    expect(checkChatText(`q${acute.repeat(3)}`)).toEqual(sent(`q${acute.repeat(3)}`));
    expect(checkChatText(`q${acute.repeat(40)} q${acute.repeat(9)}`)).toEqual(sent(`q${acute.repeat(3)} q${acute.repeat(3)}`));
    expect(checkChatText(`q${`${acute}\u200B`.repeat(9)}`)).toEqual(sent(`q${acute.repeat(3)}`));
  });

  it.each([
    "https://x.io",
    "go to HTTP://example",
    "www.x.com",
    "telcoin-claim.com",
    "claim at Telcoin-Claim.COM now",
    "t.me/abc",
    "telcoin-claim.co",
    "telcoin-claim.vip",
    "telcoin-claim\u3002com",
    "\uFF58\uFF0E\uFF43\uFF4F\uFF4D",
    "\uFF48\uFF54\uFF54\uFF50\uFF53\uFF1A\uFF0F\uFF0Fx",
    "\uFF57\uFF57\uFF57\uFF0Eabc",
    "telcoin\u200B.com",
    "telcoin\u200D.com",
    "telcoin\uFE0F.com",
    "telcoi\u0301.com",
  ])("refuses the link %s", (raw) => {
    expect(checkChatText(raw)).toEqual(LINK);
  });

  it.each(["nice hand.gg", "wp...gl", "3.5bb raise", "A.K. suited", "ok.thanks", "nice hand.to the river", "your turn.bet more"])("lets poker talk through: %s", (raw) => {
    expect(checkChatText(raw)).toEqual(sent(raw));
  });
});
