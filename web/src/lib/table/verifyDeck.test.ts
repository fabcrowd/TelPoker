import { deal, deriveDeck, type HandResultView } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { CONFIG } from "./fixtures";
import { verifyDeckAgainst } from "./verifyDeck";

const SERVER = ("0x" + "aa".repeat(32)) as `0x${string}`;
const PLAYERS = [("0x" + "01".repeat(32)) as `0x${string}`, ("0x" + "02".repeat(32)) as `0x${string}`];
const dealt = deal(deriveDeck(SERVER, PLAYERS), 2);

function result(boardTweak = 0): HandResultView {
  return {
    handId: "1", voided: false, rake: "0", uncalled: "0",
    board: dealt.board.map((c, i) => (i === 0 ? (c + boardTweak) % 52 : c)),
    seats: [
      { seat: 1, bot: false, username: "a", folded: false, hole: dealt.holes[0] ?? null, committed: "0", payout: "0" },
      { seat: 4, bot: false, username: "b", folded: false, hole: dealt.holes[1] ?? null, committed: "0", payout: "0" },
    ],
  };
}

describe("verifyDeckAgainst", () => {
  it("accepts the real deck", () => {
    expect(verifyDeckAgainst({ serverSeed: SERVER, playerSeeds: PLAYERS, snapshot: [1, 4], result: result() }).ok).toBe(true);
  });
  it("rejects a changed board and a wrong server seed", () => {
    expect(verifyDeckAgainst({ serverSeed: SERVER, playerSeeds: PLAYERS, snapshot: [1, 4], result: result(1) }).ok).toBe(false);
    const other = ("0x" + "bb".repeat(32)) as `0x${string}`;
    expect(verifyDeckAgainst({ serverSeed: other, playerSeeds: PLAYERS, snapshot: [1, 4], result: result() }).ok).toBe(false);
  });
});

describe("verifyDeckOnChain with an unreadable or empty chain", () => {
  const result = { handId: "7", voided: false, board: [], rake: "0", uncalled: "0", seats: [] };
  it("reports could-not-read, not a failed verification, when the chain read throws or the logs are outside the window", async () => {
    const { verifyDeckOnChain } = await import("./verifyDeck");
    const throwing = { request: async () => { throw new Error("rpc down"); } } as never;
    const down = await verifyDeckOnChain({ provider: throwing, reader: throwing, config: CONFIG } as never, result);
    expect(down.ok).toBe(false);
    expect(down.unavailable).toBe(true);
    const empty = {
      request: async ({ method }: { method: string }) => {
        if (method === "eth_blockNumber") return "0x100";
        if (method === "eth_getLogs") return [];
        return "0x";
      },
    } as never;
    const old = await verifyDeckOnChain({ provider: empty, reader: empty, config: CONFIG } as never, result);
    expect(old.unavailable).toBe(true);
  });
});
