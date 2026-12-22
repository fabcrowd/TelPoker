import type { TableServiceConfig } from "@telcoinpoker/shared";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { signBuyIn, signLeave, type Signer } from "./signing";

// The server refuses a relayed call whose deadline is under 600 seconds (minDeadlineSeconds) from its own clock.
const SERVER_MINIMUM_SECONDS = 600;
const NOW = 1_800_000_000;

const owner = privateKeyToAccount(generatePrivateKey()).address;
const signer: Signer = {
  config: {
    chainId: 1,
    contracts: { complianceRegistry: owner, playerVault: owner, handLedger: owner },
    tables: [],
    wsUrl: "ws://localhost/ws",
    explorerUrl: null,
  } satisfies TableServiceConfig,
  sessionKey: generatePrivateKey(),
  owner,
  nowSeconds: () => NOW,
};

describe("relayed call deadlines", () => {
  it("leave room above the server's minimum, so a call that arrives a few seconds late is still accepted", async () => {
    const buy = await signBuyIn(signer, 1, 0, 1n);
    const leave = await signLeave(signer, 1);
    for (const message of [buy, leave]) {
      expect("deadline" in message ? message.deadline : 0).toBeGreaterThanOrEqual(NOW + SERVER_MINIMUM_SECONDS + 60);
    }
  });
});
