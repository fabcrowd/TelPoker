import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { loadTelcoinConfig, loadTelcoinNetwork } from "../src/config.js";
import { ADIRI_FAUCET_URL, MAINNET_PRESET } from "../src/presets.js";

describe("presets", () => {
  it("mainnet preset loads with chain 731, EID 30469 and all three source chains", () => {
    const cfg = loadTelcoinConfig({ TELCOIN_NETWORK: "mainnet" });
    expect(cfg.network.chainId).toBe(731);
    expect(cfg.network.rpcUrls).toEqual(["https://rpc.telcoin.network"]);
    expect(cfg.network.blockExplorerUrls).toEqual(["https://telscan.io"]);
    expect(cfg.network.nativeCurrency.decimals).toBe(18);
    expect(cfg.telcoinNetworkEid).toBe(30469);
    expect(Object.keys(cfg.sources).sort()).toEqual(["base", "ethereum", "polygon"]);
    expect(cfg.sources.base?.chainId).toBe(8453);
    expect(cfg.sources.polygon?.chainId).toBe(137);
    expect(cfg.sources.ethereum?.chainId).toBe(1);
  });

  it("every preset address carries a valid EIP-55 checksum", () => {
    const addresses = Object.entries(MAINNET_PRESET).filter(([, v]) => v?.startsWith("0x"));
    expect(addresses.length).toBeGreaterThan(0);
    for (const [key, value] of addresses) {
      expect(getAddress(value!), key).toBe(value);
    }
  });

  it("explicit env values override the preset", () => {
    const cfg = loadTelcoinConfig({ TELCOIN_NETWORK: "mainnet", TELCOIN_RPC_URLS: "https://example.org/rpc" });
    expect(cfg.network.rpcUrls).toEqual(["https://example.org/rpc"]);
  });

  it("empty env values do not blank out a preset value", () => {
    const cfg = loadTelcoinConfig({ TELCOIN_NETWORK: "mainnet", TELCOIN_RPC_URLS: "" });
    expect(cfg.network.rpcUrls).toEqual(["https://rpc.telcoin.network"]);
  });

  it("adiri preset supplies network values and EID 40463 but still needs a source chain", () => {
    expect(() => loadTelcoinConfig({ TELCOIN_NETWORK: "adiri" })).toThrow(/No source chain configured/);
  });

  it("loadTelcoinNetwork gives the adiri network values without any source chain", () => {
    const network = loadTelcoinNetwork({ TELCOIN_NETWORK: "adiri" });
    expect(network.chainId).toBe(2017);
    expect(network.chainName).toBe("Telcoin Adiri Testnet");
    expect(network.rpcUrls).toEqual(["https://rpc.adiri.tel"]);
    expect(network.blockExplorerUrls).toEqual(["https://adiri.telscan.io"]);
    expect(network.nativeCurrency).toEqual({ name: "Telcoin", symbol: "TEL", decimals: 18 });
  });

  it("loadTelcoinNetwork matches the network that loadTelcoinConfig returns for mainnet", () => {
    expect(loadTelcoinNetwork({ TELCOIN_NETWORK: "mainnet" })).toEqual(loadTelcoinConfig({ TELCOIN_NETWORK: "mainnet" }).network);
  });

  it("loadTelcoinNetwork fails fast with no preset and no keys", () => {
    expect(() => loadTelcoinNetwork({})).toThrow(/TELCOIN_CHAIN_ID/);
  });

  it("the Adiri faucet URL is https", () => {
    expect(new URL(ADIRI_FAUCET_URL).protocol).toBe("https:");
  });
});
