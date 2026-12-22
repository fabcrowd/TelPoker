import { createPublicClient, createTestClient, createWalletClient, http, parseAbiItem, parseEther, type Address } from "viem";
import { base } from "viem/chains";
import { describe, expect, it } from "vitest";
import { erc20Abi } from "../src/bridge/abi.js";
import { bridgeToTelcoin, LEGACY_TO_TEL3, type BridgeStep } from "../src/bridge/bridgeToTelcoin.js";
import { loadTelcoinConfig } from "../src/config.js";

// Runs the real bridgeToTelcoin against the real Base mainnet contracts on a local anvil fork:
//   anvil --fork-url https://base-rpc.publicnode.com --port 8546
//   FORK=1 npx vitest run test/fork.base.test.ts
// The holder is impersonated on the fork only; nothing is broadcast to Base. LayerZero delivery to
// Telcoin Network cannot happen from a fork, so this proves every source-chain transaction up to PacketSent.
const fork = process.env.FORK === "1";
const FORK_RPC = process.env.FORK_RPC ?? "http://127.0.0.1:8546";
if (fork && !["127.0.0.1", "localhost", "[::1]"].includes(new URL(FORK_RPC).hostname)) {
  throw new Error("FORK_RPC must point at a local anvil fork, never a real network");
}
// Plain EOA holding legacy TEL on Base (found from recent Transfer logs of the legacy token).
const HOLDER: Address = (process.env.FORK_HOLDER as Address | undefined) ?? "0x5aafc1f252d544f744d17a4e734afd6efc47ede4";

const oftSent = parseAbiItem("event OFTSent(bytes32 indexed guid, uint32 dstEid, address indexed fromAddress, uint256 amountSentLD, uint256 amountReceivedLD)");

describe.skipIf(!fork)("Base fork: legacy upgrade + bridge to Telcoin Network", () => {
  const cfg = loadTelcoinConfig({ TELCOIN_NETWORK: "mainnet" });
  const src = cfg.sources.base!;
  const transport = http(FORK_RPC);
  const publicClient = createPublicClient({ chain: base, transport });
  const testClient = createTestClient({ chain: base, mode: "anvil", transport });

  it("runs approveLegacy, migrate, approveWrapper, quote and send on real contracts", async () => {
    await testClient.impersonateAccount({ address: HOLDER });
    try {
    await testClient.setBalance({ address: HOLDER, value: parseEther("1") });
    const rawWallet = createWalletClient({ account: HOLDER, chain: base, transport });
    // anvil has no wallet_switchEthereumChain; the fork is already Base, which is what switchChain would assert.
    const walletClient = { ...rawWallet, switchChain: async ({ id }: { id: number }) => expect(id).toBe(base.id) } as typeof rawWallet;

    const legacyBefore = await publicClient.readContract({ address: src.legacyTel!, abi: erc20Abi, functionName: "balanceOf", args: [HOLDER] });
    const tel3Before = await publicClient.readContract({ address: src.tel3, abi: erc20Abi, functionName: "balanceOf", args: [HOLDER] });
    expect(legacyBefore).toBeGreaterThan(0n);

    const confirmed: BridgeStep[] = [];
    const result = await bridgeToTelcoin(
      { publicClient: publicClient as never, walletClient: walletClient as never, config: cfg },
      { source: "base", amountWei: "max", recipient: HOLDER, upgradeLegacy: true },
      (step, status) => {
        if (status === "confirmed") confirmed.push(step);
      },
    );

    expect(confirmed).toEqual(["approveLegacy", "migrate", "approveWrapper", "quote", "send"]);
    const expectedSent = ((tel3Before + legacyBefore * LEGACY_TO_TEL3) / 10n ** 12n) * 10n ** 12n;
    expect(result.amountSentLD).toBe(expectedSent);

    const receipt = await publicClient.getTransactionReceipt({ hash: result.sendTxHash });
    expect(receipt.status).toBe("success");
    const logs = await publicClient.getLogs({ address: src.telcoinBridge, event: oftSent, blockHash: receipt.blockHash });
    expect(logs).toHaveLength(1);
    expect(logs[0]!.args.dstEid).toBe(cfg.telcoinNetworkEid);
    expect(logs[0]!.args.guid).toBe(result.guid);
    expect(logs[0]!.args.amountSentLD).toBe(expectedSent);

    const legacyAfter = await publicClient.readContract({ address: src.legacyTel!, abi: erc20Abi, functionName: "balanceOf", args: [HOLDER] });
    const tel3After = await publicClient.readContract({ address: src.tel3, abi: erc20Abi, functionName: "balanceOf", args: [HOLDER] });
    expect(legacyAfter).toBe(0n);
    expect(tel3After).toBe(tel3Before + legacyBefore * LEGACY_TO_TEL3 - expectedSent);

    } finally {
      await testClient.stopImpersonatingAccount({ address: HOLDER });
    }
  }, 120_000);
});
