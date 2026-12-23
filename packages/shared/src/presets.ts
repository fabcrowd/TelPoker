import type { Env } from "./config.js";
import type { DisplayUnit } from "./units/displayUnit.js";

/**
 * Verified network presets, expressed as config keys so they pass the same validation as env.
 * Explicit env values override a preset. Verified 2026-12-20:
 * - chain 731, RPC, explorer: ethereum-lists eip155-731.json; rpc.telcoin.network answers eth_chainId 0x2db.
 * - LayerZero EIDs (30469 Telcoin, 40463 Adiri): metadata.layerzero-api.com/v1/metadata/deployments.
 * - Contract addresses: github.com/Telcoin-Association/tel-v3 deployments/{ethereum,polygon,base}.json.
 * - Legacy TEL: TokenMigration.oldToken() read on each chain.
 */
const SATELLITE_CONTRACTS = {
  TEL3: "0x7E13B43065380aCdeC1c2d138c579cbBbafA0731",
  TELCOIN_BRIDGE: "0x6A7E6616653e84eee0c70257eC2E3d79A4476a7e",
  MINT_BURN_WRAPPER: "0x4A1c2ab0661651Ee55C41DB1239F292e00C3D149",
  TOKEN_MIGRATION: "0x2703E00cAE30A7707e4d18C38f8CB6A4a40c2703",
} as const;

function satellite(prefix: string, chainId: number, legacyTel: string): Env {
  return {
    [`${prefix}_CHAIN_ID`]: String(chainId),
    [`${prefix}_TEL3`]: SATELLITE_CONTRACTS.TEL3,
    [`${prefix}_TELCOIN_BRIDGE`]: SATELLITE_CONTRACTS.TELCOIN_BRIDGE,
    [`${prefix}_MINT_BURN_WRAPPER`]: SATELLITE_CONTRACTS.MINT_BURN_WRAPPER,
    [`${prefix}_TOKEN_MIGRATION`]: SATELLITE_CONTRACTS.TOKEN_MIGRATION,
    [`${prefix}_LEGACY_TEL`]: legacyTel,
  };
}

export const MAINNET_PRESET: Env = {
  TELCOIN_CHAIN_ID: "731",
  TELCOIN_CHAIN_NAME: "Telcoin Network",
  TELCOIN_RPC_URLS: "https://rpc.telcoin.network",
  TELCOIN_EXPLORER_URLS: "https://telscan.io",
  TELCOIN_NETWORK_EID: "30469",
  ...satellite("ETHEREUM", 1, "0x467Bccd9d29f223BcE8043b84E8C8B282827790F"),
  ...satellite("POLYGON", 137, "0xdF7837DE1F2Fa4631D716CF2502f8b230F1dcc32"),
  ...satellite("BASE", 8453, "0x09bE1692ca16e06f536F0038fF11D1dA8524aDB1"),
};

/**
 * Adiri network values only; testnet source-chain contracts come from env (Sepolia deployments).
 * Checked 2026-12-20: chain 2017 and the RPC are in the telcoin-network repo (genesis.rs, etc/test-and-attest.sh), and
 * rpc.adiri.tel answers eth_chainId 0x7e1. adiri.telscan.io is the Telcoin Explorer with a "Testnet" badge and serves
 * Adiri block numbers. EID 40463: LayerZero metadata API (see above).
 */
export const ADIRI_PRESET_ENV: Env = {
  TELCOIN_CHAIN_ID: "2017",
  TELCOIN_CHAIN_NAME: "Telcoin Adiri Testnet",
  TELCOIN_RPC_URLS: "https://rpc.adiri.tel",
  TELCOIN_EXPLORER_URLS: "https://adiri.telscan.io",
  TELCOIN_NETWORK_EID: "40463",
};

/**
 * The units the site shows amounts in. Source: the owner's decision of 2026-12-22 (tasks/todo.md): the testnet counts in
 * chips, 10,000,000 chips to one test TEL, and mainnet stays in TEL.
 */
export const MAINNET_DISPLAY_UNIT: DisplayUnit = { name: "TEL", namePlural: "TEL", weiPerUnit: 10n ** 18n };
export const ADIRI_DISPLAY_UNIT: DisplayUnit = { name: "chip", namePlural: "chips", weiPerUnit: 10n ** 11n };

/** The unit of the chain the tables run on. TEL while the chain is unknown: it is never wrong about a value. */
export function displayUnitFor(chainId: number | null): DisplayUnit {
  return chainId !== null && String(chainId) === ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID ? ADIRI_DISPLAY_UNIT : MAINNET_DISPLAY_UNIT;
}

/**
 * Adiri testnet faucet page. Read 2026-12-20: HTTP 200, heading "Adiri Testnet Faucet". The page requires a wallet
 * connection ("Connect your MetaMask or other EVM-compatible wallet to request from the Telcoin Network Testnet").
 * The amount and the cooldown are not stated on the page.
 */
export const ADIRI_FAUCET_URL = "https://www.telcoin.network/faucet";

export function presetFor(name: string | undefined): Env {
  switch (name?.trim().toLowerCase()) {
    case "mainnet":
      return MAINNET_PRESET;
    case "adiri":
      return ADIRI_PRESET_ENV;
    default:
      return {};
  }
}
