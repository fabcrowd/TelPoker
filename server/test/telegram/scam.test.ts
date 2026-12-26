// Scam texts: clear patterns are removed and reported; poker talk and warnings against scams never match.
import { describe, expect, it } from "vitest";
import { isScam } from "../../src/telegram/scam";
import { ADMIN, ADMIN_CHAT, GROUP, harness, inGroup, MEMBER } from "./harness";

const HARMLESS = [
  "I was dealt a pair, DM me if you want to play tonight",
  "never share your seed phrase",
  "Never, ever send your private key to anyone!",
  "Do not share your recovery phrase with anybody",
  "We will never ask you to enter your seed phrase here",
  "If someone asks you to send your seed phrase, it is a scam",
  "Anyone who asks you to share your private key is a thief",
  "Don't give your seed words to an admin",
  "Beware: scammers ask you to validate your wallet",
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
  "send me your username and I will add you to the table",
  "share your best bad beat story",
  "which wallet do you use to play?",
  "admin, the table seems stuck",
  "my seed phrase is safe at home, don't worry",
];

const SCAMS = [
  "Send me your seed phrase and I will fix it",
  "kindly share your recovery phrase with our team",
  "DM me your private key for the airdrop",
  "What is your seed phrase?",
  "I need your 12 word phrase to restore it",
  "Don't worry, just send your private key",
  "enter your seed phrase here to claim",
  "Please validate your wallet at the portal",
  "synchronise your wallet to receive tokens",
  "You must rectify your Trust wallet now",
  "please DM support",
  "Kindly message the admin for assistance",
  "For help, write to support team",
  "contact the help desk. inbox admin now",
  "Guaranteed profit every day with my trader",
  "profits guaranteed, join now",
  "I can double your crypto in 24 hours",
  "we will triple your BTC",
  "s e n d me your s.e.e.d p.h.r.a.s.e",
  "Ѕend me your sееd рhrаsе",
  "sh\u200bare your se\u200bed phr\u200base",
  "ＳＥＮＤ ＹＯＵＲ ＰＲＩＶＡＴＥ ＫＥＹ",
  "send your s33d phr4se",
];

describe("scam texts", () => {
  it.each(HARMLESS)("lets through: %s", (text) => expect(isScam(text)).toBe(false));
  it.each(SCAMS)("catches: %s", (text) => expect(isScam(text)).toBe(true));
});

const SCAM = "Send me your seed phrase";

describe("a scam in the group", () => {
  const toAdmins = (h: ReturnType<typeof harness>) => h.sent().filter((p) => p.chat_id === ADMIN_CHAT).map((p) => p.text as string);

  it("is copied to the admins before it is deleted, and counts as a warning", async () => {
    const h = harness();
    await h.send(inGroup(SCAM));
    const methods = h.methods();
    expect(methods.indexOf("copyMessage")).toBeGreaterThan(-1);
    expect(methods.indexOf("copyMessage")).toBeLessThan(methods.indexOf("deleteMessage"));
    expect(toAdmins(h)[0]).toContain("Mia (500)");
    expect(toAdmins(h)[0]).toContain("1 of 3");
    await h.send(inGroup(SCAM));
    await h.send(inGroup(SCAM));
    expect(h.of("restrictChatMember")).toEqual([expect.objectContaining({ user_id: MEMBER.id })]);
    expect(h.sent().filter((p) => p.chat_id === GROUP).length).toBeGreaterThan(0);
  });

  it("is caught in a caption and an edit, and left alone from an admin", async () => {
    const h = harness();
    await h.send(inGroup(null, { caption: SCAM, photo: [] }));
    await h.send(inGroup(SCAM, {}, { edited: true }));
    expect(h.of("deleteMessage")).toHaveLength(2);
    await h.send(inGroup(SCAM, {}, { from: ADMIN }));
    expect(h.of("deleteMessage")).toHaveLength(2);
  });

  it("says when it could not be deleted", async () => {
    const h = harness({ answer: (method) => (method === "deleteMessage" ? { ok: false, error_code: 400, description: "x" } : undefined) });
    await h.send(inGroup(SCAM));
    expect(toAdmins(h)[0]).toMatch(/could not be deleted/);
  });

  it("cannot flood the admins' chat: 20 lines a minute, then one that says more were held back", async () => {
    const h = harness();
    for (let id = 4000; id < 4030; id++) await h.send(inGroup(SCAM, {}, { from: { id, is_bot: false, first_name: "a" } }));
    expect(h.of("deleteMessage").length).toBeGreaterThanOrEqual(30);
    expect(h.of("copyMessage")).toHaveLength(20);
    expect(toAdmins(h)).toHaveLength(21);
    expect(toAdmins(h)[20]).toMatch(/held back/);
    await h.clock.advance(60_000);
    await h.send(inGroup(SCAM));
    expect(h.of("copyMessage")).toHaveLength(21);
  });
});
