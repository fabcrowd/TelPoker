import { describe, expect, it } from "vitest";
import { HandRecordError, assertHandRecord, handRecordSchema } from "../../src/stats/validate";
import type { HandRecord } from "../../src/stats/types";

const PA = `0x${"a".repeat(40)}` as const;
const PB = `0x${"b".repeat(40)}` as const;
const PC = `0x${"c".repeat(40)}` as const;

const valid = (): HandRecord => ({
  handId: "v1",
  tableId: "t1",
  endedAt: new Date("2026-12-20T00:00:00.000Z"),
  bigBlindWei: 100n,
  lastStreetDealt: "preflop",
  seats: [{ seat: 0, player: PA }, { seat: 1, player: PB }, { seat: 2, player: PC }],
  actions: [
    { street: "preflop", seat: 0, type: "postSmallBlind", amountWei: 50n },
    { street: "preflop", seat: 1, type: "postBigBlind", amountWei: 100n },
    { street: "preflop", seat: 2, type: "fold", amountWei: 0n },
    { street: "preflop", seat: 0, type: "fold", amountWei: 0n },
  ],
  showdownSeats: [],
  results: [
    { seat: 0, committedWei: 50n, collectedWei: 0n },
    { seat: 1, committedWei: 100n, collectedWei: 150n },
    { seat: 2, committedWei: 0n, collectedWei: 0n },
  ],
  rakeWei: 0n,
});

function expectCode(h: HandRecord, code: string): void {
  try {
    assertHandRecord(h);
  } catch (e) {
    expect(e).toBeInstanceOf(HandRecordError);
    expect((e as HandRecordError).code).toBe(code);
    return;
  }
  throw new Error(`expected ${code} but record was accepted`);
}

describe("assertHandRecord", () => {
  it("accepts a valid record", () => {
    expect(() => assertHandRecord(valid())).not.toThrow();
  });

  it("refuses empty seats", () => {
    expectCode({ ...valid(), seats: [], actions: [], results: [] }, "EMPTY_SEATS");
  });

  it("refuses duplicate seat numbers and duplicate players", () => {
    const v = valid();
    expectCode({ ...v, seats: [{ seat: 0, player: PA }, { seat: 0, player: PB }] }, "DUPLICATE_SEAT");
    expectCode({ ...v, seats: [{ seat: 0, player: PA }, { seat: 1, player: PA }] }, "DUPLICATE_PLAYER");
  });

  it("refuses a non-positive big blind", () => {
    expectCode({ ...valid(), bigBlindWei: 0n }, "BAD_BIG_BLIND");
    expectCode({ ...valid(), bigBlindWei: -1n }, "BAD_BIG_BLIND");
  });

  it("refuses negative amounts and negative rake", () => {
    const v = valid();
    const actions = [...v.actions];
    actions[0] = { street: "preflop", seat: 0, type: "postSmallBlind", amountWei: -50n };
    expectCode({ ...v, actions }, "NEGATIVE_AMOUNT");
    expectCode({ ...v, rakeWei: -1n }, "NEGATIVE_RAKE");
  });

  it("refuses unknown seats in actions, showdown and results", () => {
    const v = valid();
    expectCode({ ...v, actions: [...v.actions, { street: "preflop", seat: 9, type: "fold", amountWei: 0n }] }, "UNKNOWN_SEAT");
    expectCode({ ...v, showdownSeats: [9] }, "UNKNOWN_SEAT");
    expectCode({ ...v, results: [...v.results.slice(0, 2), { seat: 9, committedWei: 0n, collectedWei: 0n }] }, "UNKNOWN_SEAT");
  });

  it("refuses results that are not exactly one per seat", () => {
    const v = valid();
    expectCode({ ...v, results: v.results.slice(0, 2) }, "RESULT_COUNT");
    const dup = [...v.results.slice(0, 2), { seat: 1, committedWei: 0n, collectedWei: 0n }];
    expectCode({ ...v, results: dup }, "RESULT_COUNT");
  });

  it("refuses a committedWei that does not match the actions", () => {
    const v = valid();
    const results = v.results.map((r) => (r.seat === 0 ? { ...r, committedWei: 51n } : r));
    expectCode({ ...v, results }, "COMMITTED_MISMATCH");
  });

  it("refuses chips not conserved, even by 1 wei", () => {
    const v = valid();
    const more = v.results.map((r) => (r.seat === 1 ? { ...r, collectedWei: 151n } : r));
    expectCode({ ...v, results: more }, "CHIPS_NOT_CONSERVED");
    const less = v.results.map((r) => (r.seat === 1 ? { ...r, collectedWei: 149n } : r));
    expectCode({ ...v, results: less }, "CHIPS_NOT_CONSERVED");
    expectCode({ ...v, rakeWei: 1n }, "CHIPS_NOT_CONSERVED");
  });

  it("refuses fold or check with a non-zero amount", () => {
    const v = valid();
    const actions = [...v.actions];
    actions[2] = { street: "preflop", seat: 2, type: "fold", amountWei: 1n };
    expectCode({ ...v, actions }, "NONZERO_FOLD_CHECK");
    actions[2] = { street: "preflop", seat: 2, type: "check", amountWei: 1n };
    expectCode({ ...v, actions }, "NONZERO_FOLD_CHECK");
  });

  it("refuses an action on a street after lastStreetDealt", () => {
    const v = valid();
    expectCode({ ...v, actions: [...v.actions, { street: "flop", seat: 1, type: "check", amountWei: 0n }] }, "STREET_NOT_DEALT");
  });

  it("refuses a seat acting after it folded", () => {
    const v = valid();
    expectCode({ ...v, actions: [...v.actions, { street: "preflop", seat: 2, type: "fold", amountWei: 0n }] }, "ACTION_AFTER_FOLD");
  });
});

describe("handRecordSchema", () => {
  const toJson = (h: HandRecord): unknown =>
    JSON.parse(JSON.stringify(h, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));

  it("round-trips a record, including an amount above 2^53", () => {
    const big = 9007199254740993n; // 2^53 + 1, not representable as a double
    const v = valid();
    const h: HandRecord = {
      ...v,
      actions: v.actions.map((a) => (a.seat === 1 && a.type === "postBigBlind" ? { ...a, amountWei: big } : a)),
      results: v.results.map((r) =>
        r.seat === 1 ? { ...r, committedWei: big, collectedWei: big + 50n } : r,
      ),
    };
    const parsed = handRecordSchema.parse(toJson(h));
    expect(parsed).toEqual(h);
    expect(parsed.results[1]?.committedWei).toBe(big);
    expect(() => assertHandRecord(parsed)).not.toThrow();
    expect(handRecordSchema.parse(toJson(parsed))).toEqual(parsed);
  });

  it("rejects malformed amounts, addresses and dates", () => {
    const json = toJson(valid()) as Record<string, unknown>;
    expect(handRecordSchema.safeParse({ ...json, bigBlindWei: "-1" }).success).toBe(false);
    expect(handRecordSchema.safeParse({ ...json, bigBlindWei: "1.5" }).success).toBe(false);
    expect(handRecordSchema.safeParse({ ...json, endedAt: "yesterday" }).success).toBe(false);
    expect(
      handRecordSchema.safeParse({ ...json, seats: [{ seat: 0, player: "0xABC" }] }).success,
    ).toBe(false);
  });
});
