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
  { type: "showCards", table: 1, handId: "5", cards: [false, false] },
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
      { type: "showCards", table: 1, handId: "5", cards: [true] },
      {},
    ];
    for (const bad of bads) expect(clientMessageSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it("takes a claim with or without a claim id, keeps the id, and refuses a bad one", () => {
    const bare = { type: "claimSeat", table: 1, seat: 2 };
    expect(clientMessageSchema.parse(bare)).toEqual(bare);
    for (const claimId of ["3b9d6f0a-1c2e-4f5a-9b8c-7d6e5f4a3b2c", "a", "A1-".padEnd(64, "z")]) {
      expect(clientMessageSchema.parse({ ...bare, claimId })).toEqual({ ...bare, claimId });
    }
    for (const claimId of ["", "a".repeat(65), "a b", "a_b", "a.b", 7]) {
      expect(clientMessageSchema.safeParse({ ...bare, claimId }).success, JSON.stringify(claimId)).toBe(false);
    }
  });

  it("takes a vote to add a bot, with or without a seat, and refuses a bad seat", () => {
    const vote = { type: "startVote", table: 1, motion: { kind: "addBot" } };
    expect(clientMessageSchema.parse(vote)).toEqual(vote);
    const named = { ...vote, motion: { kind: "addBot", seat: 4 } };
    expect(clientMessageSchema.parse(named)).toEqual(named);
    for (const seat of [-1, 9, 1.5, "2", null]) {
      const bad = { ...vote, motion: { kind: "addBot", seat } };
      expect(clientMessageSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("takes the host's actions, and nothing else under that name", () => {
    const host = (act: object) => clientMessageSchema.safeParse({ type: "hostAct", table: 1, act }).success;
    for (const act of [{ kind: "removeBot", seat: 2 }, { kind: "addBot" }, { kind: "addBot", seat: 8 }, { kind: "raiseBlinds", level: 0 }, { kind: "lowerBlinds", level: 2 }, { kind: "resetBlinds", level: 2 }]) expect(host(act), act.kind).toBe(true);
    // A change of the blinds names the level the host saw.
    for (const act of [{ kind: "raiseBlinds" }, { kind: "lowerBlinds", level: -1 }, { kind: "resetBlinds", level: 1.5 }]) expect(host(act), act.kind).toBe(false);
    for (const act of [{ kind: "removeBot" }, { kind: "addBot", seat: 9 }, { kind: "removeSeat", seat: 1 }, { kind: "sweep" }]) expect(host(act), act.kind).toBe(false);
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
