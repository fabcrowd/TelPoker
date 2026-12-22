import type { TelcoinConfig } from "../src/config.js";

export const A = {
  tel3: "0x1111111111111111111111111111111111111111",
  legacy: "0x2222222222222222222222222222222222222222",
  migration: "0x3333333333333333333333333333333333333333",
  wrapper: "0x4444444444444444444444444444444444444444",
  bridge: "0x5555555555555555555555555555555555555555",
  user: "0x6666666666666666666666666666666666666666",
  recipient: "0x7777777777777777777777777777777777777777",
} as const;

export const testConfig: TelcoinConfig = {
  network: {
    chainId: 2017,
    chainName: "Telcoin Adiri Testnet",
    rpcUrls: ["https://rpc.adiri.tel"],
    nativeCurrency: { name: "Telcoin", symbol: "TEL", decimals: 18 },
  },
  sources: {
    base: {
      chainId: 8453,
      tel3: A.tel3,
      legacyTel: A.legacy,
      tokenMigration: A.migration,
      mintBurnWrapper: A.wrapper,
      telcoinBridge: A.bridge,
    },
  },
  telcoinNetworkEid: 30999,
};

export function validEnv(): Record<string, string> {
  return {
    TELCOIN_NETWORK: "adiri",
    TELCOIN_NETWORK_EID: "30999",
    BASE_CHAIN_ID: "8453",
    BASE_TEL3: A.tel3,
    BASE_MINT_BURN_WRAPPER: A.wrapper,
    BASE_TELCOIN_BRIDGE: A.bridge,
  };
}
