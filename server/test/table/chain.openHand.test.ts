// The real adapter's openHand: a revert in the block is answered like a refused simulation.
import type { Address } from "viem";
import { describe, expect, it } from "vitest";
import { createChainAdapter } from "../../src/table/chain";
import { CallRevertedError, HaltedError, type ChainAdapter } from "../../src/table/types";

const ADDRESS: Address = "0x00000000000000000000000000000000000000a1";

function adapter(failure: Error): ChainAdapter {
  const relayer = { submit: () => Promise.reject(failure) };
  const publicClient = { call: () => Promise.resolve({}) };
  return createChainAdapter({ publicClient: publicClient as never, relayer: relayer as never, relayerAddress: ADDRESS, handLedger: ADDRESS, playerVault: ADDRESS, chainId: 2017 });
}

describe("openHand", () => {
  it("opens no hand when the call passed its simulation and reverted in the block", async () => {
    await expect(adapter(new CallRevertedError("openHand")).openHand(1, 5n, `0x${"22".repeat(32)}`)).resolves.toBeNull();
  });

  it("passes every other failure on", async () => {
    await expect(adapter(new HaltedError("openHand paid no fee")).openHand(1, 5n, `0x${"22".repeat(32)}`)).rejects.toBeInstanceOf(HaltedError);
  });
});
