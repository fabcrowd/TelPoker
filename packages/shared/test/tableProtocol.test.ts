import { describe, expect, it } from "vitest";
import { clientMessageSchema, tableAuthMessage } from "../src/index.js";

const sig = `0x${"ab".repeat(65)}`;
const seed = `0x${"cd".repeat(32)}`;

const valid = [
  { type: "auth", owner: "0x00000000000000000000000000000000000000a1", signature: sig },
  { type: "watch", table: 1 },
  { type: "seed", table: 1, handId: "1767225600000", seat: 2, playerSeed: seed, signature: sig },
  { type: "action", table: 1, handId: "5", seq: 3, action: 3, amount: "2000000000000000000", deadline: 1767225600, signature: sig },
  { type: "buyIn", table: 1, seat: 0, amount: "100000000000000000000", nonce: "7", deadline: 1767225600, signature: sig },
  { type: "leave", table: 1, nonce: "8", deadline: 1767225600, signature: sig },
  { type: "showCards", table: 1, handId: "5", cards: [true, false] },
  { type: "ping" },
];

describe("client message schemas", () => {
  it("accepts every message kind", () => {
    for (const msg of valid) expect(clientMessageSchema.safeParse(msg).success, JSON.stringify(msg)).toBe(true);
  });

  it("keeps wei and ids as decimal strings", () => {
    const parsed = clientMessageSchema.parse(valid[3]);
    expect(parsed.type === "action" && typeof parsed.amount).toBe("string");
    for (const bad of [{ ...valid[3], amount: 5 }, { ...valid[3], amount: "-1" }, { ...valid[3], amount: "1.5" }, { ...valid[3], amount: "01" }, { ...valid[3], handId: 5 }]) {
      expect(clientMessageSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("rejects unknown types, bad ranges, short signatures and extra fields in types", () => {
    const bads = [
      { type: "nope" },
      { type: "watch", table: 0 },
      { type: "watch", table: 1.5 },
      { ...valid[3], action: 4 },
      { ...valid[3], seq: -1 },
      { ...valid[2], seat: 9 },
      { ...valid[2], playerSeed: "0x1234" },
      { ...valid[0], signature: "0x00" },
      { ...valid[0], owner: "0x123" },
      { ...valid[4], nonce: "1".repeat(79) },
      { type: "showCards", table: 1, handId: "5", cards: [false, false] },
      { type: "showCards", table: 1, handId: "5", cards: [true] },
      {},
    ];
    for (const bad of bads) expect(clientMessageSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it("binds the sign-in text to the chain, the contract and the nonce", () => {
    const base = { chainId: 2017, handLedger: "0x00000000000000000000000000000000000000A1" as const, nonce: "n1" };
    const text = tableAuthMessage(base);
    expect(text).toContain("Chain: 2017");
    expect(text).toContain("0x00000000000000000000000000000000000000a1");
    expect(tableAuthMessage({ ...base, nonce: "n2" })).not.toBe(text);
    expect(tableAuthMessage({ ...base, chainId: 1 })).not.toBe(text);
  });
});
