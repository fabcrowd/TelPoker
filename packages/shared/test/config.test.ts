import { describe, expect, it } from "vitest";
import { ConfigError, loadTelcoinConfig, type Env } from "../src/config.js";
import { A, validEnv } from "./helpers.js";

describe("loadTelcoinConfig", () => {
  it("loads a valid env with the adiri preset", () => {
    const cfg = loadTelcoinConfig(validEnv());
    expect(cfg.network.chainId).toBe(2017);
    expect(cfg.network.rpcUrls).toEqual(["https://rpc.adiri.tel"]);
    expect(cfg.network.nativeCurrency.decimals).toBe(18);
    expect(cfg.telcoinNetworkEid).toBe(30999);
    expect(cfg.sources.base?.mintBurnWrapper).toBe(A.wrapper);
    expect(cfg.sources.ethereum).toBeUndefined();
  });

  it("names the missing key", () => {
    // No preset here: the adiri and mainnet presets supply TELCOIN_NETWORK_EID themselves.
    const env: Env = { ...validEnv(), TELCOIN_CHAIN_ID: "2017", TELCOIN_CHAIN_NAME: "Custom", TELCOIN_RPC_URLS: "https://rpc.adiri.tel" };
    delete env.TELCOIN_NETWORK;
    delete env.TELCOIN_NETWORK_EID;
    expect(() => loadTelcoinConfig(env)).toThrow(/TELCOIN_NETWORK_EID/);
    const env2 = validEnv();
    delete env2.BASE_MINT_BURN_WRAPPER;
    expect(() => loadTelcoinConfig(env2)).toThrow(/BASE_MINT_BURN_WRAPPER/);
  });

  it("has no defaults when TELCOIN_NETWORK is unset", () => {
    const env = validEnv();
    delete env.TELCOIN_NETWORK;
    expect(() => loadTelcoinConfig(env)).toThrow(/TELCOIN_CHAIN_ID/);
  });

  it("rejects an invalid address and names the key", () => {
    const env = { ...validEnv(), BASE_TEL3: "0x1234" };
    const err = (() => {
      try {
        loadTelcoinConfig(env);
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as ConfigError).key).toBe("BASE_TEL3");
  });

  it("requires legacy token and migration together", () => {
    const env = { ...validEnv(), BASE_LEGACY_TEL: A.legacy };
    expect(() => loadTelcoinConfig(env)).toThrow(/BASE_TOKEN_MIGRATION/);
  });
});
