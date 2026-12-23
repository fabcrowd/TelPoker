// The real adapter's claimBlocker: the chain reads behind a claim on a house bot's seat (PLAN 3.12 "Taking a bot's seat").
import type { Address } from "viem";
import { describe, expect, it } from "vitest";
import { createChainAdapter } from "../../src/table/chain";
import { CLAIM_KEY_MARGIN_SECONDS } from "../../src/table/types";

const addr = (n: string): Address => `0x${n.padStart(40, "0")}`;
const [LEDGER, VAULT, REGISTRY, RELAYER, OPERATOR, TREASURY, PLAYER, KEY] = ["a1", "a2", "a3", "b1", "c1", "c2", "d1", "e1"].map(addr) as Address[] as [
  Address, Address, Address, Address, Address, Address, Address, Address,
];
const ZERO = addr("0");
const MIN = 100n;

interface Chain {
  lobby: bigint;
  flags: number;
  paused: boolean;
  key: Address;
  expiry: bigint;
  blockTime: bigint;
}

function blocker(over: Partial<Chain> = {}) {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const c: Chain = { lobby: MIN, flags: 0, paused: false, key: KEY, expiry: now + 3600n, blockTime: now, ...over };
  const answers: Record<string, unknown> = {
    operator: OPERATOR,
    treasury: TREASURY,
    lobbyBalance: c.lobby,
    paused: c.paused,
    registry: REGISTRY,
    flagsOf: c.flags,
    sessionKeyOf: [c.key, c.expiry],
  };
  const publicClient = {
    readContract: ({ functionName }: { functionName: string }) => Promise.resolve(answers[functionName]),
    getBlock: () => Promise.resolve({ timestamp: c.blockTime }),
  };
  const chain = createChainAdapter({ publicClient: publicClient as never, relayer: {} as never, relayerAddress: RELAYER, handLedger: LEDGER, playerVault: VAULT, chainId: 2017 });
  return (player: Address = PLAYER) => chain.claimBlocker(player, MIN);
}

describe("claimBlocker", () => {
  it("lets a player through who could buy in", async () => {
    expect(await blocker()()).toBeNull();
  });

  it("refuses the addresses the contract refuses at buy-in", async () => {
    for (const staff of [OPERATOR, TREASURY, RELAYER]) expect(await blocker()(staff)).toBe("staff");
  });

  it("names a paused vault, a flag, a short lobby balance and a missing key", async () => {
    expect(await blocker({ paused: true })()).toBe("paused");
    expect(await blocker({ flags: 1 })()).toBe("flagged");
    expect(await blocker({ lobby: MIN - 1n })()).toBe("balance");
    expect(await blocker({ key: ZERO })()).toBe("sessionKey");
  });

  it("wants the key to outlast the margin, by the block's clock or ours, whichever is later", async () => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const soon = now + BigInt(CLAIM_KEY_MARGIN_SECONDS) - 30n;
    expect(await blocker({ expiry: soon })()).toBe("sessionKey");
    // Adiri makes no block while nothing waits: a stale block must not pass a key that is about to end.
    expect(await blocker({ expiry: soon, blockTime: now - 3600n })()).toBe("sessionKey");
  });
});
