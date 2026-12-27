import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { E2E_HAND_COUNT, E2E_PLAYER_ADDRESS, E2E_PLAYER_KEY, e2eSettleHash } from "../scripts/lib/e2ePlayer";
import { seedE2eHands } from "../scripts/lib/seedData";
import { handsRepo } from "../src/repos/hands";
import { statsRepo } from "../src/repos/stats";
import { freshDb } from "./helpers";

describe("the known player of the browser tests", () => {
  it("has the address of its key", () => {
    expect(privateKeyToAccount(E2E_PLAYER_KEY).address).toBe(E2E_PLAYER_ADDRESS);
  });

  it("gets its hands once, newest first, over two pages", async () => {
    const db = await freshDb();
    try {
      await seedE2eHands(db, E2E_PLAYER_ADDRESS);
      await seedE2eHands(db, E2E_PLAYER_ADDRESS);
      const { hands, nextBefore } = await handsRepo(db).myHands(E2E_PLAYER_ADDRESS, 50, null);
      expect(nextBefore).toBeNull();
      expect(hands.map((h) => Number(h.handNumber))).toEqual(Array.from({ length: E2E_HAND_COUNT }, (_, i) => E2E_HAND_COUNT - i));
      expect(hands.filter((h) => h.netWei === "0")).toHaveLength(1);
      expect(hands.some((h) => BigInt(h.netWei) > 0n) && hands.some((h) => BigInt(h.netWei) < 0n)).toBe(true);
      for (const h of hands) {
        const recorded = Number(h.handNumber) % 2 === 0;
        expect(h.settleTxHash).toBe(recorded ? e2eSettleHash(Number(h.handNumber)) : null);
        expect(h.holeCards === null && h.board === null).toBe(!recorded);
      }
      expect(hands.find((h) => h.handNumber === "6")?.endedAt).toBe(hands.find((h) => h.handNumber === "5")?.endedAt);
      // Off the leaderboard: the pages other browser tests measure must not change.
      expect((await statsRepo(db, new Set()).leaderboardPage("net", "all", 100, E2E_PLAYER_ADDRESS)).total).toBe(0);
    } finally {
      await db.close();
    }
  });
});
