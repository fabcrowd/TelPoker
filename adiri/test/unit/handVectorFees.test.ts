import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeVHand, encodeVHand } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { renderHandsFile } from "../../scripts/handVectorRecorder.js";
import { buildFeeScenarios, buildScenarios } from "../../scripts/handVectorScenarios.js";

const HANDS_FILE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../contracts/test/vectors/hands.json");
const U = 10n ** 15n;

describe("hand vector recorder with hand fees", () => {
  const plain = buildScenarios(1n);
  const fees = buildFeeScenarios(1000n);

  it("fee-free scenarios record a zero fee", () => {
    expect(plain.length).toBeGreaterThan(0);
    for (const h of plain) expect(h.handFee).toBe(0n);
  });

  it("covers the four fee cases", () => {
    expect(fees.map((h) => h.name)).toEqual([
      "fee: normal hand",
      "fee: side pot",
      "fee: seat holding exactly the fee is not dealt in",
      "fee: rake at the cap",
    ]);
    for (const h of fees) expect(h.handFee).toBeGreaterThan(0n);
  });

  it("the file carries handFees parallel to hands", () => {
    const text = renderHandsFile([...plain, ...fees]);
    const json = JSON.parse(text) as { version: number; hands: string[]; handFees: number[] };
    expect(json.version).toBe(1);
    expect(json.hands).toHaveLength(plain.length + fees.length);
    expect(json.handFees).toHaveLength(json.hands.length);
    expect(json.handFees.slice(0, plain.length).every((f) => f === 0)).toBe(true);
    expect(json.handFees.slice(plain.length)).toEqual(fees.map((h) => Number(h.handFee)));
  });

  it("fee hands: start stacks are before the fee, final stacks after settle", () => {
    const normal = fees[0]!;
    const total = normal.startStacks.reduce((a, b) => a + b, 0n);
    const end = normal.finalStacks.reduce((a, b) => a + b, 0n);
    expect(total).toBe(end + normal.rake + normal.handFee * BigInt(normal.seatNumbers.length));
  });

  it("a seat holding exactly the fee is left out of the recorded hand", () => {
    const h = fees[2]!;
    expect(h.startStacks.every((s) => s > h.handFee)).toBe(true);
    expect(h.seatNumbers).toEqual([0, 1]);
    expect(h.playerSeeds).toHaveLength(2);
  });

  it("side pot hand has an all-in for less; cap hand pays exactly the cap", () => {
    expect(fees[1]!.startStacks.some((s) => s === 30n * U)).toBe(true);
    expect(fees[3]!.rake).toBe(fees[3]!.rakeCap);
  });

  it("existing fee-free hands in hands.json are byte-identical", () => {
    const json = JSON.parse(readFileSync(HANDS_FILE, "utf8")) as { hands: `0x${string}`[]; handFees?: string[] };
    for (let i = 0; i < plain.length; i++) {
      expect(encodeVHand(plain[i]!)).toBe(json.hands[i]);
      expect(decodeVHand(json.hands[i]!).name).toBe(plain[i]!.name);
    }
    expect(json.handFees).toHaveLength(json.hands.length);
  });
});
