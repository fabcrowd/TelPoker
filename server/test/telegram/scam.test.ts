// Scam texts: a match is only reported to the admins. The message stays and nobody is warned or muted.
import { describe, expect, it } from "vitest";
import { isScam } from "../../src/telegram/scam";
import { ADMIN, ADMIN_CHAT, BOT_USER, GROUP, groupChat, harness, inGroup, MEMBER, type Harness } from "./harness";

const HARMLESS = [
  "I was dealt a pair, DM me if you want to play tonight",
  "never share your seed phrase",
  "Do not share your recovery phrase with anybody",
  "We will never ask you to enter your seed phrase here",
  "If someone asks you to send your seed phrase, it is a scam",
  "Anyone who asks you to share your private key is a thief",
  "Don't give your seed words to an admin",
  "Beware: scammers ask you to validate your wallet",
  "Real admins won't ask you to share your seed phrase",
  "The site will not ask you to send your private key",
  "Support would not tell you to share your phrase",
  "Someone messaged me saying 'validate your wallet'. Report him.",
  "Please DM the admin about the bug",
  "@ada_admin please message the admin team",
  "please DM support",
  "is support online?",
  "my wallet does not connect",
  "double up on the river",
  "I doubled my money with that call",
  "can you double your chips before the blinds go up",
  "I wrote down my seed phrase on paper",
  "how do I back up my private key?",
  "MetaMask will show you your secret phrase only once",
  "you can import your private key into MetaMask",
  "the support page explains the network values",
  "did the admin reply to you?",
  "I will message the admin about it later",
  "message me after the hand",
  "write to me if you want a rematch",
  "there is no guaranteed profit in poker",
  "nothing is guaranteed, not even with aces",
  "the profit on that hand was huge",
  "I need your help with the buy-in",
  "send me your username and I will get back to you",
  "share your best bad beat story",
  "which wallet do you use to play?",
  "admin, the table seems stuck",
  "my seed phrase is safe at home, don't worry",
];

const SCAMS = [
  "Send me your seed phrase and I will fix it",
  "send your phrase",
  "kindly share your recovery phrase with our team",
  "DM me your private key for the airdrop",
  "What is your seed phrase?",
  "I need your 12 word phrase to restore it",
  "Don't worry, just send your private key",
  "enter your seed phrase here to claim",
  "Please validate your wallet at the portal",
  "synchronise your wallet to receive tokens",
  "You must rectify your Trust wallet now",
  "verify your wallet to claim the airdrop",
  "Connect your wallet to unlock your rewards",
  "import your phrase to restore access",
  "wallet rectification is open today",
  "please DM @wallet_support",
  "Kindly message the admin @real_helper for assistance",
  "For help, write to @support_desk",
  "Guaranteed profit every day with my trader",
  "Never miss out: guaranteed daily profits",
  "profits guaranteed, join now",
  "the profit is 100% guaranteed",
  "I can double your crypto in 24 hours",
  "we will triple your BTC",
  "send 1 ETH get 2 back",
  "Send 0.5 ETH, receive 1 ETH back",
  "s e n d me your s.e.e.d p.h.r.a.s.e",
  "Ѕend me your sееd рhrаsе",
  "sh\u200bare your se\u200bed phr\u200base",
  "ＳＥＮＤ ＹＯＵＲ ＰＲＩＶＡＴＥ ＫＥＹ",
  "send your s33d phr4se",
];

const STAFF = new Set(["ada_admin", "tp_help_bot"]);

describe("scam texts", () => {
  it.each(HARMLESS)("lets through: %s", (text) => expect(isScam(text, STAFF)).toBe(false));
  it.each(SCAMS)("catches: %s", (text) => expect(isScam(text, STAFF)).toBe(true));
});

const SCAM = "Send me your seed phrase";
const toAdmins = (h: Harness) => h.sent().filter((p) => p.chat_id === ADMIN_CHAT).map((p) => p.text as string);
const punishments = (h: Harness) => ["deleteMessage", "restrictChatMember", "banChatMember"].flatMap((method) => h.of(method));
const inGroupSent = (h: Harness) => h.sent().filter((p) => p.chat_id === GROUP);

describe("a match in the group", () => {
  it("is copied to the admins with one line, and nothing is done", async () => {
    const h = harness();
    await h.send(inGroup(SCAM, { message_id: 9 }));
    expect(h.of("copyMessage")).toEqual([{ chat_id: ADMIN_CHAT, from_chat_id: GROUP, message_id: 9 }]);
    expect(toAdmins(h)).toEqual(["Possible scam text from Mia (500). Nothing was done. Reply /del or /ban in the group, or /ban 500."]);
    expect(punishments(h)).toEqual([]);
    expect(inGroupSent(h)).toEqual([]);
  });

  it("goes on to the other handlers", async () => {
    const h = harness();
    await h.send(inGroup("guaranteed profits, how do I get chips?", { reply_to_message: { message_id: 3, date: 0, chat: groupChat(), from: BOT_USER, text: "x" } }));
    expect(toAdmins(h)).toHaveLength(1);
    expect(h.sent().some((p) => p.chat_id === MEMBER.id)).toBe(true);
  });

  it("is not judged in a command, so that /report with a quoted scam reaches the admins as a report", async () => {
    const h = harness();
    await h.send(inGroup("/report he said send me your seed phrase", { reply_to_message: { message_id: 4, date: 0, chat: groupChat(), from: { id: 7, is_bot: false, first_name: "Sam" }, text: SCAM } }));
    expect(h.of("copyMessage").map((p) => p.message_id)).toEqual([4]);
    expect(toAdmins(h)).toHaveLength(1);
    expect(toAdmins(h)[0]).toMatch(/^Report from Mia/);
  });

  it("is reported for a redirect only when it names somebody who is no admin and not the bot", async () => {
    const h = harness({
      answer: (method) => (method === "getChatAdministrators" ? { ok: true, result: [{ status: "creator", user: { ...ADMIN, username: "Ada_Admin" } }] } : undefined),
    });
    await h.send(inGroup(`please DM support @ada_admin or @${BOT_USER.username}`));
    expect(toAdmins(h)).toEqual([]);
    await h.send(inGroup("please DM support @ada_admin2"));
    expect(toAdmins(h)).toHaveLength(1);
  });

  it("is found in a caption, and left alone from an admin", async () => {
    const h = harness();
    await h.send(inGroup(null, { caption: SCAM, photo: [] }));
    await h.send(inGroup(SCAM, {}, { from: ADMIN }));
    expect(toAdmins(h)).toHaveLength(1);
  });

  it("is reported once per message and once per person in 10 minutes", async () => {
    const h = harness();
    await h.send(inGroup(SCAM, { message_id: 9 }));
    await h.send(inGroup(SCAM, { message_id: 9 }, { edited: true }));
    await h.send(inGroup(SCAM, { media_group_id: "a" }));
    expect(toAdmins(h)).toHaveLength(1);
    await h.clock.advance(10 * 60_000);
    await h.send(inGroup(SCAM, { message_id: 9 }, { edited: true }));
    expect(toAdmins(h)).toHaveLength(1);
    await h.send(inGroup(SCAM));
    expect(toAdmins(h)).toHaveLength(2);
  });

  it("gets no copy when the link rules remove it", async () => {
    const h = harness();
    await h.send(inGroup(`${SCAM} at evil.example`, { entities: [{ type: "url", offset: 28, length: 12 }] }));
    expect(h.of("copyMessage")).toEqual([]);
  });

  it("cannot flood the admins' chat: copies and lines share the cap of 20 a minute", async () => {
    const h = harness();
    for (let id = 4000; id < 4030; id++) await h.send(inGroup(SCAM, {}, { from: { id, is_bot: false, first_name: "a" } }));
    expect(h.of("copyMessage")).toHaveLength(10);
    expect(toAdmins(h)).toHaveLength(11);
    expect(toAdmins(h)[10]).toMatch(/held back/);
  });
});
