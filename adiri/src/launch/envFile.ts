import { existsSync } from "node:fs";
import { dirname } from "node:path";
import type { Hex } from "viem";
import { rpcUrlFor } from "../mode.js";
import { loadRecordedKey, writeSecretFile } from "./keys.js";
import { isInside, REPO_ROOT, type LaunchTarget } from "./paths.js";
import { loadRecord, type LaunchRecord } from "./record.js";

/** Pure: the hosted table service's settings that come from the deployment, and the launch config's low-balance mark, so that the server warns where `launch:status` does. */
export function serverSettings(record: LaunchRecord, relayerKey: Hex, relayerLowWei: bigint): Record<string, string> {
  return {
    TELCOIN_NETWORK: record.network,
    TABLE_IDS: record.tables.map((t) => t.id).join(","),
    HAND_LEDGER_ADDRESS: record.contracts.ledger,
    PLAYER_VAULT_ADDRESS: record.contracts.vault,
    COMPLIANCE_REGISTRY_ADDRESS: record.contracts.registry,
    RELAYER_PRIVATE_KEY: relayerKey,
    TABLE_RPC_URL: rpcUrlFor(record.mode),
    RELAYER_MIN_BALANCE_WEI: relayerLowWei.toString(),
  };
}

/** Pure: the text of the env file. */
export function envFileText(settings: Readonly<Record<string, string>>): string {
  return [
    "# TelcoinPoker table service. Holds the relayer's private key: never commit, copy or log this file.",
    "# The host's own settings (database, origins, proxies, PUBLIC_WS_URL) are not here: see infra/.env.example.",
    ...Object.entries(settings).map(([name, value]) => `${name}=${value}`),
    "",
  ].join("\n");
}

/** Pure: the settings of an env file written by envFileText. */
export function parseEnvFile(text: string): Record<string, string> {
  return Object.fromEntries(text.split(/\r?\n/).filter((l) => l !== "" && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}

/** Writes the server's env file outside the repo. Never overwrites. Returns the lines to print, which never hold the key. */
export function writeServerEnv(target: LaunchTarget, out: string, relayerLowWei: bigint): string[] {
  if (isInside(out, REPO_ROOT)) throw new Error(`refusing to write the relayer key inside the repo: ${out}`);
  if (existsSync(out)) throw new Error(`refusing to overwrite ${out}`);
  if (!existsSync(dirname(out))) throw new Error(`the folder of ${out} does not exist`);
  const record = loadRecord(target);
  const settings = serverSettings(record, loadRecordedKey(target.keyDir, "relayer", record.roles.relayer), relayerLowWei);
  const { ownerOnly } = writeSecretFile(out, envFileText(settings));
  return [
    `Server env file written: ${out}`,
    `It sets ${Object.keys(settings).join(", ")}. The relayer's key is in the file and is not shown here.`,
    ...(ownerOnly ? [] : ["WARNING: the file could not be limited to the current user; limit it by hand."]),
    "The host's own settings (database, origins, proxies, PUBLIC_WS_URL) are not in it: see infra/.env.example. Delete this file once the server has the values.",
  ];
}
