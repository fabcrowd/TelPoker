import { keccak256, stringToHex, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import {
  HAND_BET,
  HAND_RAKE_BPS,
  HAND_RAKE_CAP,
  HAND_START_STACK,
  assertFeePositive,
  burstOrderProblems,
  derivedCostWei,
  expectedSettlement,
  feePaid,
  planActs,
  seqOrderProblems,
  settlementProblems,
  transferProblems,
  type OrderedTx,
  type TransferObservation,
} from "../../src/funded.js";

const exactTransfer: TransferObservation = {
  senderBefore: 1_000_000n,
  senderAfter: 1_000_000n - 3n - 21_000n * 7n,
  recipientBefore: 0n,
  recipientAfter: 3n,
  value: 3n,
  gasUsed: 21_000n,
  effectiveGasPrice: 7n,
};

describe("fee paid above zero", () => {
  it("passes a receipt with a fee", () => {
    expect(feePaid({ gasUsed: 21_000n, effectiveGasPrice: 7n })).toBe(147_000n);
    expect(() => assertFeePositive({ gasUsed: 21_000n, effectiveGasPrice: 7n })).not.toThrow();
  });
  it("fails a receipt with a zero gas price", () => {
    expect(() => assertFeePositive({ gasUsed: 21_000n, effectiveGasPrice: 0n })).toThrow(/not above zero/);
  });
  it("fails a receipt with zero gas used", () => {
    expect(() => assertFeePositive({ gasUsed: 0n, effectiveGasPrice: 7n })).toThrow(/not above zero/);
  });
});

describe("exact transfer accounting", () => {
  it("accepts an exact transfer", () => {
    expect(transferProblems(exactTransfer)).toEqual([]);
  });
  it("fails when the sender's balance change is off by one wei", () => {
    expect(transferProblems({ ...exactTransfer, senderAfter: exactTransfer.senderAfter + 1n })).toHaveLength(1);
    expect(transferProblems({ ...exactTransfer, senderAfter: exactTransfer.senderAfter - 1n })).toHaveLength(1);
  });
  it("fails when the recipient gains one wei too many or too few", () => {
    expect(transferProblems({ ...exactTransfer, recipientAfter: 4n })).toHaveLength(1);
    expect(transferProblems({ ...exactTransfer, recipientAfter: 2n })).toHaveLength(1);
  });
});

describe("burst in game order", () => {
  const inOrder: OrderedTx[] = [
    { nonce: 5, blockNumber: 100n, transactionIndex: 0 },
    { nonce: 6, blockNumber: 100n, transactionIndex: 1 },
    { nonce: 7, blockNumber: 101n, transactionIndex: 0 },
  ];
  it("accepts block and index rising with the nonce, whatever the array order", () => {
    expect(burstOrderProblems(inOrder)).toEqual([]);
    expect(burstOrderProblems([...inOrder].reverse())).toEqual([]);
  });
  it("fails when a later nonce lands in an earlier block", () => {
    const swapped = [inOrder[0] as OrderedTx, { nonce: 6, blockNumber: 99n, transactionIndex: 3 }, inOrder[2] as OrderedTx];
    expect(burstOrderProblems(swapped).length).toBeGreaterThan(0);
  });
  it("fails when a later nonce has a lower index in the same block", () => {
    const swapped = [{ nonce: 5, blockNumber: 100n, transactionIndex: 1 }, { nonce: 6, blockNumber: 100n, transactionIndex: 0 }];
    expect(burstOrderProblems(swapped)).toHaveLength(1);
  });
  it("fails when two nonces share the same block and index", () => {
    expect(burstOrderProblems([{ nonce: 5, blockNumber: 100n, transactionIndex: 0 }, { nonce: 6, blockNumber: 100n, transactionIndex: 0 }])).toHaveLength(1);
  });
  it("fails on a missing nonce", () => {
    expect(burstOrderProblems([inOrder[0] as OrderedTx, inOrder[2] as OrderedTx]).length).toBeGreaterThan(0);
  });
  it("fails when acts applied out of seq order", () => {
    expect(seqOrderProblems([0, 1, 2, 3])).toEqual([]);
    expect(seqOrderProblems([0, 2, 1, 3]).length).toBeGreaterThan(0);
  });
});

describe("expected settlement from the TypeScript reference", () => {
  const serverSeed: Hex = keccak256(stringToHex("unit server seed"));
  const seeds = (n: number): Hex[] => Array.from({ length: n }, (_, i) => keccak256(stringToHex(`unit player ${i}`)));

  it("plans one bet per seat and one fold for three or more seats", () => {
    expect(planActs(2)).toHaveLength(2);
    expect(planActs(9)).toHaveLength(10);
    expect(planActs(9)[9]).toMatchObject({ seat: 0, action: 0, amount: 0n });
  });

  for (const n of [2, 6, 9]) {
    it(`conserves chips and agrees with itself for ${n} seats`, () => {
      const input = { serverSeed, playerSeeds: seeds(n), acts: planActs(n), startStack: HAND_START_STACK, rakeBps: HAND_RAKE_BPS, rakeCap: HAND_RAKE_CAP };
      const expected = expectedSettlement(input);
      const uncapped = (BigInt(n) * HAND_BET * BigInt(HAND_RAKE_BPS)) / 10_000n;
      expect(expected.rake).toBe(uncapped > HAND_RAKE_CAP ? HAND_RAKE_CAP : uncapped);
      expect(settlementProblems(expected, { mask: expected.mask, rake: expected.rake, stacks: expected.stacks }, HAND_START_STACK)).toEqual([]);
    });
  }

  it("fails on a wrong winner mask", () => {
    const expected = expectedSettlement({ serverSeed, playerSeeds: seeds(6), acts: planActs(6), startStack: HAND_START_STACK, rakeBps: HAND_RAKE_BPS, rakeCap: HAND_RAKE_CAP });
    const wrong = { mask: expected.mask ^ 0b10, rake: expected.rake, stacks: expected.stacks };
    expect(settlementProblems(expected, wrong, HAND_START_STACK).join(" ")).toMatch(/winner mask/);
  });

  it("fails on a wrong rake and on chips that do not add up", () => {
    const expected = expectedSettlement({ serverSeed, playerSeeds: seeds(2), acts: planActs(2), startStack: HAND_START_STACK, rakeBps: HAND_RAKE_BPS, rakeCap: HAND_RAKE_CAP });
    expect(settlementProblems(expected, { mask: expected.mask, rake: expected.rake + 1n, stacks: expected.stacks }, HAND_START_STACK).join(" ")).toMatch(/rake/);
    const stolen = expected.stacks.map((s, i) => (i === 0 ? s + 1n : s));
    expect(settlementProblems(expected, { mask: expected.mask, rake: expected.rake, stacks: stolen }, HAND_START_STACK).join(" ")).toMatch(/not conserved/);
  });

  it("a folded seat never wins, even with the best cards", () => {
    // Over many seeds, a seat that folded is never in the mask.
    for (let i = 0; i < 40; i += 1) {
      const seed = keccak256(stringToHex(`fold check ${i}`));
      const expected = expectedSettlement({ serverSeed: seed, playerSeeds: seeds(6), acts: planActs(6), startStack: HAND_START_STACK, rakeBps: HAND_RAKE_BPS, rakeCap: HAND_RAKE_CAP });
      expect(expected.mask & 1).toBe(0);
    }
  });
});

describe("derived cost", () => {
  it("multiplies gas by the base fee", () => {
    expect(derivedCostWei(100n, 7n)).toBe(700n);
  });
});
