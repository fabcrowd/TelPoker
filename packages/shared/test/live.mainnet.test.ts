import { createPublicClient, http, parseEther, type Address } from "viem";
import { base } from "viem/chains";
import { describe, expect, it } from "vitest";
import { telcoinBridgeAbi } from "../src/bridge/abi.js";
import { addressToBytes32 } from "../src/bridge/amounts.js";
import { loadTelcoinConfig } from "../src/config.js";

// Read-only checks against real mainnet RPCs. Run with LIVE=1 npm test. Sends no transactions.
const decimalsAbi = [
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint8" }] },
] as const;
const bridgeTokenAbi = [
  { type: "function", name: "token", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
] as const;
const migrationOldTokenAbi = [
  { type: "function", name: "oldToken", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
] as const;
const live = process.env.LIVE === "1";
const PROBE_RECIPIENT: Address = "0x000000000000000000000000000000000000dEaD";

describe.skipIf(!live)("live mainnet (read-only)", () => {
  const cfg = loadTelcoinConfig({ TELCOIN_NETWORK: "mainnet" });
  const tn = createPublicClient({ transport: http(cfg.network.rpcUrls[0]) });
  const baseClient = createPublicClient({ chain: base, transport: http(process.env.BASE_RPC ?? "https://base-rpc.publicnode.com") });
  const src = cfg.sources.base!;

  const sourceRpcs = [
    { name: "ethereum", rpc: "https://ethereum-rpc.publicnode.com", client: undefined },
    { name: "polygon", rpc: "https://polygon-bor-rpc.publicnode.com", client: undefined },
    { name: "base", rpc: undefined, client: baseClient },
  ] as const;

  it.each(sourceRpcs)("$name: bridge token() is the TEL3 preset and migration oldToken() is the legacy TEL preset", async ({ name, rpc, client }) => {
    const source = cfg.sources[name]!;
    const pc = client ?? createPublicClient({ transport: http(rpc) });
    const bridgeToken = await pc.readContract({ address: source.telcoinBridge, abi: bridgeTokenAbi, functionName: "token" });
    expect(bridgeToken.toLowerCase()).toBe(source.tel3.toLowerCase());
    const oldToken = await pc.readContract({ address: source.tokenMigration!, abi: migrationOldTokenAbi, functionName: "oldToken" });
    expect(oldToken.toLowerCase()).toBe(source.legacyTel!.toLowerCase());
  });

  it("Telcoin Network RPC reports chain 731", async () => {
    expect(await tn.getChainId()).toBe(cfg.network.chainId);
  });

  it("NativeBridge has code on Telcoin Network", async () => {
    const code = await tn.getCode({ address: src.telcoinBridge });
    expect(code && code.length > 2).toBe(true);
  });

  it("TEL3 on Base has 18 decimals", async () => {
    const decimals = await baseClient.readContract({ address: src.tel3, abi: decimalsAbi, functionName: "decimals" });
    expect(decimals).toBe(18);
  });

  it("Base TelcoinBridge quotes a native fee for 1 TEL to Telcoin Network with empty extraOptions", async () => {
    const amount = parseEther("1");
    const fee = (await baseClient.readContract({
      address: src.telcoinBridge,
      abi: telcoinBridgeAbi,
      functionName: "quoteSend",
      args: [
        {
          dstEid: cfg.telcoinNetworkEid,
          to: addressToBytes32(PROBE_RECIPIENT),
          amountLD: amount,
          minAmountLD: amount,
          extraOptions: "0x",
          composeMsg: "0x",
          oftCmd: "0x",
        },
        false,
      ],
    })) as { nativeFee: bigint; lzTokenFee: bigint };
    expect(fee.nativeFee).toBeGreaterThan(0n);
  });
});
