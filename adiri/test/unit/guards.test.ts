import type { Hash } from "viem";
import { describe, expect, it } from "vitest";
import { classifyDelegationError, classifyEip170, classifyGapError } from "../../src/classify.js";
import {
  HAND_RAKE_BPS,
  HAND_RAKE_CAP,
  HAND_START_STACK,
  MAX_FEE_PER_GAS_WEI,
  MAX_TIP_WEI,
  capFees,
  deployGasRequired,
  expectedSettlement,
  findFoldedWinnerSalt,
  foldedSeatHoldsBest,
  handSeeds,
  pinDecision,
  planActs,
  shortfallWei,
  worstCaseWei,
} from "../../src/funded.js";
import { MAX_IN_FLIGHT, Rig } from "../../src/rig.js";
import type { Signer } from "../../src/signer.js";

describe("fee ceiling", () => {
  it("offers 2 x base fee plus the tip, with the node's tip clamped", () => {
    expect(capFees(7n, 5n)).toEqual({ maxFeePerGas: 19n, maxPriorityFeePerGas: 5n });
    expect(capFees(7n, 1_000_000_000n)).toEqual({ maxFeePerGas: 14n + MAX_TIP_WEI, maxPriorityFeePerGas: MAX_TIP_WEI });
  });
  it("throws above the ceiling and accepts exactly at it", () => {
    expect(() => capFees(MAX_FEE_PER_GAS_WEI, 0n)).toThrow(/fee ceiling/);
    expect(() => capFees(MAX_FEE_PER_GAS_WEI / 2n, 0n)).not.toThrow();
    expect(() => capFees(MAX_FEE_PER_GAS_WEI / 2n + 1n, 0n)).toThrow(/fee ceiling/);
  });
  it("throws without a base fee", () => {
    expect(() => capFees(null, 1n)).toThrow(/no base fee/);
  });
});

describe("worst-case budget", () => {
  it("sums gas x count x price plus the value moved", () => {
    expect(worstCaseWei([{ gas: 21_000n, count: 3 }, { gas: 100n, count: 2 }], 10n, 5n)).toBe(21_000n * 3n * 10n + 100n * 2n * 10n + 5n);
  });
  it("reports the missing wei, or zero when covered", () => {
    expect(shortfallWei(100n, 150n)).toBe(50n);
    expect(shortfallWei(150n, 150n)).toBe(0n);
    expect(shortfallWei(200n, 150n)).toBe(0n);
  });
});

describe("EIP-170 deployment gas", () => {
  it("counts every part of a 24,577-byte deposit", () => {
    expect(deployGasRequired(5, 24_577)).toBe(4_971_949n);
  });
  it("needs 200 more gas for one more byte of runtime code", () => {
    expect(deployGasRequired(5, 24_577) - deployGasRequired(5, 24_576)).toBeGreaterThanOrEqual(200n);
  });
});

describe("feature classification is narrow", () => {
  it("EIP-170: enforced only for a reverted receipt or a code-size error", () => {
    expect(classifyEip170({ kind: "mined", status: "reverted", deployedBytes: 0 }, 24_577)).toBe("enforced");
    expect(classifyEip170({ kind: "error", message: "max code size exceeded" }, 24_577)).toBe("enforced");
    expect(classifyEip170({ kind: "mined", status: "success", deployedBytes: 24_577 }, 24_577)).toBe("accepted");
  });
  it("EIP-170: network errors, rate limits, funds and timeouts are unclassified", () => {
    for (const message of ["HTTP request failed", "429 Too Many Requests", "insufficient funds for gas * price + value", "timed out", "intrinsic gas too low"]) {
      expect(classifyEip170({ kind: "error", message }, 24_577), message).toBe("unclassified");
    }
    expect(classifyEip170({ kind: "mined", status: "success", deployedBytes: 100 }, 24_577)).toBe("unclassified");
  });
  it("gapped nonce: rejected only when the error names the nonce as too high, a gap or not the next", () => {
    for (const message of ["nonce too high", "nonce gap: tx nonce 7 is not the next nonce", "Nonce is too high: expected 3"]) {
      expect(classifyGapError(message), message).toBe("rejected");
    }
    for (const message of ["HTTP request failed", "rate limit exceeded", "insufficient funds", "nonce too low", "already known", "timeout"]) {
      expect(classifyGapError(message), message).toBe("unclassified");
    }
  });
  it("EIP-7702: unsupported only when the error names the transaction type or the authorization list", () => {
    for (const message of ["unsupported transaction type: 4", "invalid transaction type", "authorization list not supported", "EIP-7702 authorizationList is unsupported"]) {
      expect(classifyDelegationError(message), message).toBe("unsupported");
    }
    for (const message of ["HTTP request failed", "429 rate limit", "insufficient funds for transfer", "request timed out", "execution reverted"]) {
      expect(classifyDelegationError(message), message).toBe("unclassified");
    }
  });
});

describe("a folded best hand", () => {
  it("is found by searching seeds, and the folded seat is not in the winner mask", () => {
    const id = 106n;
    const salt = findFoldedWinnerSalt(id, 6);
    const { serverSeed, playerSeeds } = handSeeds(id, 6, salt);
    const expected = expectedSettlement({ serverSeed, playerSeeds, acts: planActs(6), startStack: HAND_START_STACK, rakeBps: HAND_RAKE_BPS, rakeCap: HAND_RAKE_CAP });
    expect(foldedSeatHoldsBest(expected.scores)).toBe(true);
    expect(expected.scores[0]).toBeGreaterThan(Math.max(...expected.scores.slice(1)));
    expect(expected.mask & 1).toBe(0);
  });
  it("rejects a hand where the folded seat is not the best", () => {
    expect(foldedSeatHoldsBest([5, 9, 1])).toBe(false);
    expect(foldedSeatHoldsBest([9, 9, 1])).toBe(false);
  });
});

describe("rake cap", () => {
  it("a two-seat pot of 800 hits the cap", () => {
    const { serverSeed, playerSeeds } = handSeeds(1n, 2);
    const expected = expectedSettlement({ serverSeed, playerSeeds, acts: planActs(2, 400n), startStack: HAND_START_STACK, rakeBps: HAND_RAKE_BPS, rakeCap: HAND_RAKE_CAP });
    expect(expected.rake).toBe(HAND_RAKE_CAP);
  });
});

interface FakeOptions {
  failSendAt?: number;
  failWith?: string;
  pendingCount?: number;
  /** When set, waitForReceipt waits for this promise before answering. */
  gate?: Promise<void>;
}

function fakeSigner(options: FakeOptions = {}): { signer: Signer; sends: number[]; waits: Hash[]; blockReads: () => number } {
  const sends: number[] = [];
  const waits: Hash[] = [];
  let blockReads = 0;
  const hashOf = (n: number): Hash => `0x${n.toString(16).padStart(64, "0")}`;
  const signer = {
    address: "0x1111111111111111111111111111111111111111",
    guard: <T>(fn: () => Promise<T>): Promise<T> => fn(),
    publicClient: {
      getTransactionCount: async () => options.pendingCount ?? 0,
      getBlock: async () => {
        blockReads += 1;
        return { baseFeePerGas: 7n };
      },
      estimateMaxPriorityFeePerGas: async () => 1n,
      getTransaction: async ({ hash }: { hash: Hash }) => ({ hash, from: "0x1111111111111111111111111111111111111111", to: "0x2222222222222222222222222222222222222222", nonce: 0 }),
    },
    send: async (request: { nonce?: number }) => {
      const n = request.nonce ?? -1;
      if (options.failSendAt === sends.length) throw new Error(options.failWith ?? "rpc exploded");
      sends.push(n);
      return hashOf(n);
    },
    waitForReceipt: async (hash: Hash) => {
      waits.push(hash);
      if (options.gate !== undefined) await options.gate;
      return { gasUsed: 1n, effectiveGasPrice: 1n, blockNumber: 1n, transactionIndex: 0, status: "success", contractAddress: null, logs: [] };
    },
  } as unknown as Signer;
  return { signer, sends, waits, blockReads: () => blockReads };
}

describe("rig", () => {
  it("a failed send resyncs the nonce, poisons the rig, says how many were accepted, and stops later sends", async () => {
    const { signer, sends } = fakeSigner({ failSendAt: 2, pendingCount: 2 });
    const rig = new Rig(signer);
    await rig.resync();
    await rig.refreshFees();
    await rig.send({ gas: 1n });
    await rig.send({ gas: 1n });
    await expect(rig.send({ gas: 1n })).rejects.toThrow(/after 2 transaction\(s\) were accepted/);
    expect(rig.poisoned).toMatch(/rpc exploded/);
    expect(rig.takeNonce()).toBe(2);
    await expect(rig.send({ gas: 1n })).rejects.toThrow(/poisoned/);
    expect(sends).toEqual([2, 3]);
  });

  it("the poison message keeps the node's first error line and adds the offered fees, gas limit and nonce", async () => {
    const { signer } = fakeSigner({ failSendAt: 0, failWith: "nonce too high\nsecond line that is dropped", pendingCount: 4 });
    const rig = new Rig(signer);
    await rig.resync();
    await rig.refreshFees();
    await expect(rig.send({ gas: 21_000n }, 9)).rejects.toThrow(/nonce too high/);
    const reason = rig.poisoned ?? "";
    expect(reason).toContain("nonce too high");
    expect(reason).not.toContain("second line");
    expect(reason).toContain("maxFeePerGas 15");
    expect(reason).toContain("maxPriorityFeePerGas 1");
    expect(reason).toContain("gas limit 21000");
    expect(reason).toContain("nonce 9");
  });

  it("a pipeline stops cleanly at the failed send", async () => {
    const { signer, sends } = fakeSigner({ failSendAt: 1 });
    const rig = new Rig(signer);
    await expect(rig.pipeline([{ gas: 1n }, { gas: 1n }, { gas: 1n }])).rejects.toThrow(/rpc exploded/);
    expect(sends).toHaveLength(1);
  });

  it("waits for the pending receipts when MAX_IN_FLIGHT transactions are pending", async () => {
    const { signer, sends, waits } = fakeSigner();
    const rig = new Rig(signer);
    await rig.refreshFees();
    for (let i = 0; i < MAX_IN_FLIGHT; i += 1) await rig.send({ gas: 1n });
    expect(waits).toHaveLength(0);
    await rig.send({ gas: 1n });
    expect(waits).toHaveLength(1);
    expect(sends).toHaveLength(MAX_IN_FLIGHT + 1);
  });

  it("an explicit poison stops every later send", async () => {
    const { signer, sends } = fakeSigner();
    const rig = new Rig(signer);
    await rig.refreshFees();
    rig.poison("test failed");
    await expect(rig.send({ gas: 1n })).rejects.toThrow(/poisoned/);
    expect(sends).toHaveLength(0);
  });

  it("a send blocked in the wait for room never sends once the rig is poisoned", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { signer, sends, waits } = fakeSigner({ gate });
    const rig = new Rig(signer);
    await rig.refreshFees();
    for (let i = 0; i < MAX_IN_FLIGHT; i += 1) await rig.send({ gas: 1n });
    const blocked = rig.send({ gas: 1n });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(waits).toHaveLength(1);
    rig.poison("the test timed out");
    release();
    await expect(blocked).rejects.toThrow(/poisoned/);
    expect(sends).toHaveLength(MAX_IN_FLIGHT);
  });

  it("a pipeline longer than the in-flight cap refreshes the fees between chunks", async () => {
    const { signer, sends, blockReads } = fakeSigner();
    const rig = new Rig(signer);
    const total = MAX_IN_FLIGHT * 2 + 1;
    const confirmed = await rig.pipeline(Array.from({ length: total }, () => ({ gas: 1n })));
    expect(confirmed).toHaveLength(total);
    expect(sends).toHaveLength(total);
    // one refresh at the start, one after each of the two waits for room
    expect(blockReads()).toBe(3);
  });

  it("reports sent-but-unconfirmed hashes and the records confirmed so far", async () => {
    const { signer } = fakeSigner();
    const rig = new Rig(signer);
    await rig.refreshFees();
    const first = await rig.send({ gas: 1n });
    await rig.send({ gas: 1n });
    await rig.confirm(first);
    expect(rig.confirmedSoFar()).toHaveLength(1);
    expect(rig.sentButUnconfirmed()).toEqual([{ hash: `0x${"1".padStart(64, "0")}`, nonce: 1 }]);
  });
});

describe("pin decision", () => {
  it("covers every combination of mode, pin flag and pin file", () => {
    expect(pinDecision("real", false, true)).toEqual({ action: "compare" });
    expect(pinDecision("real", false, false)).toMatchObject({ action: "refuse", message: expect.stringContaining("--pin") });
    expect(pinDecision("real", true, false)).toEqual({ action: "pin" });
    expect(pinDecision("real", true, true)).toMatchObject({ action: "refuse", message: expect.stringContaining("delete it by hand") });
    expect(pinDecision("fork", false, false)).toEqual({ action: "none" });
    expect(pinDecision("fork", false, true)).toEqual({ action: "none" });
    expect(pinDecision("fork", true, false).action).toBe("refuse");
    expect(pinDecision("fork", true, true).action).toBe("refuse");
  });
});
