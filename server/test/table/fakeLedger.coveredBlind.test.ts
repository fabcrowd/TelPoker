// The test ledger must close a street as HandLedger does: a lone bettor who covers every opponent is not asked (PLAN 3.12).
import { Phase } from "@telcoinpoker/shared";
import { encodeAbiParameters, keccak256, toHex, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { FakeLedger } from "./fakeLedger";

const word = (byte: string): Hex => `0x${byte.repeat(32)}`;
const SIGNATURE: Hex = `0x${"11".repeat(64)}1b`;

/** Heads-up on the 5/10 test table: seat 0 is the button and posts the small blind, seat 1 the big blind. */
async function dealtHand(bigBlindStack: bigint): Promise<FakeLedger> {
  const ledger = new FakeLedger();
  [100n, bigBlindStack].forEach((stack, seat) => {
    const owner: Address = `0x${String(seat + 1).padStart(40, "0")}`;
    ledger.seatPlayer(seat, owner, stack, owner);
  });
  await ledger.openHand(1, 1n, keccak256(toHex("seed")));
  await ledger.startAndDeal({
    handId: 1n,
    playerSeeds: [word("01"), word("02")],
    seedSigs: [SIGNATURE, SIGNATURE],
    smallBlindSeat: 0,
    bigBlindSeat: 1,
    commitments: encodeAbiParameters([{ type: "bytes32[]" }], [[word("03"), word("04")]]),
  });
  return ledger;
}

describe("a short big blind on the test ledger", () => {
  it.each([3n, 5n])("asks nobody when the big blind is all in for %s", async (stack) => {
    const ledger = await dealtHand(stack);
    expect(await ledger.handStatus(1n)).toMatchObject({ phase: Phase.AwaitDeal, actorSeat: null });
  });

  it("still asks the small blind when the big blind is all in above it", async () => {
    const ledger = await dealtHand(7n);
    expect(await ledger.handStatus(1n)).toMatchObject({ phase: Phase.Betting, actorSeat: 0 });
  });
});
