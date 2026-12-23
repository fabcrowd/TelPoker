import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Address, Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { addressOf } from "../table/keys.js";
import { assertKeyDir } from "./paths.js";

/** The launch keys, one file each, so that a machine gets only the key it needs. */
export const LAUNCH_ROLES = ["operator", "compliance", "relayer", "treasury"] as const;
export type LaunchRole = (typeof LAUNCH_ROLES)[number];
export type LaunchAddresses = Record<LaunchRole, Address>;

const KEY_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const OWNER_ONLY = 0o600;

/** Keys beside the four roles: they hold no role in the contracts and are made when they are missing. */
export type HelperKeyName = "faucet" | "gifts" | `bot-${number}`;
export type KeyName = LaunchRole | HelperKeyName;

export const keyFile = (dir: string, name: KeyName): string => join(dir, `${name}.key`);
export const botKeyName = (bot: number): HelperKeyName => `bot-${bot}`;

/** Windows ignores a file's mode: there the file's access list is cut down to the current user. Returns false when that failed. */
function restrictToOwner(file: string): boolean {
  if (process.platform !== "win32") return true;
  const system = join(process.env.SystemRoot ?? "C:/Windows", "System32");
  const who = spawnSync(join(system, "whoami.exe"), ["/user", "/fo", "csv", "/nh"], { encoding: "utf8", windowsHide: true });
  const sid = /S-1-[0-9-]+/.exec(who.stdout ?? "")?.[0];
  if (sid === undefined) return false;
  return spawnSync(join(system, "icacls.exe"), [file, "/inheritance:r", "/grant:r", `*${sid}:F`], { stdio: "ignore", windowsHide: true }).status === 0;
}

/** Writes a new file only the current user can read. The access list is set while the file is still empty. Throws when the file exists. */
export function writeSecretFile(file: string, text: string): { ownerOnly: boolean } {
  writeFileSync(file, "", { flag: "wx", mode: OWNER_ONLY });
  const ownerOnly = restrictToOwner(file);
  writeFileSync(file, text);
  return { ownerOnly };
}

/** Creates the four launch keys. Refuses when any of the files exists. Returns the addresses only. */
export function createLaunchKeys(dir: string): { addresses: LaunchAddresses; ownerOnly: boolean } {
  assertKeyDir(dir);
  const existing = LAUNCH_ROLES.map((role) => keyFile(dir, role)).filter((f) => existsSync(f));
  if (existing.length > 0) throw new Error(`refusing to overwrite existing key files: ${existing.join(", ")}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let ownerOnly = true;
  const addresses = {} as LaunchAddresses;
  for (const role of LAUNCH_ROLES) {
    const key = generatePrivateKey();
    ownerOnly = writeSecretFile(keyFile(dir, role), `${key}\n`).ownerOnly && ownerOnly;
    addresses[role] = addressOf(key);
  }
  return { addresses, ownerOnly };
}

export interface MissingKeys {
  /** Null when the four role keys were already there. */
  core: LaunchAddresses | null;
  /** The faucet, gift-wallet and house-bot keys made now. */
  extra: { name: HelperKeyName; address: Address }[];
  ownerOnly: boolean;
}

/**
 * Adds what is missing and never rewrites a file. The four role keys are all or nothing (createLaunchKeys refuses a partly
 * filled folder, where a new key would not be the deployment's); the faucet, gift and bot keys are added one by one.
 */
export function addMissingKeys(dir: string, bots: number): MissingKeys {
  const made = LAUNCH_ROLES.every((role) => existsSync(keyFile(dir, role))) ? null : createLaunchKeys(dir);
  assertKeyDir(dir);
  let ownerOnly = made?.ownerOnly ?? true;
  const names: HelperKeyName[] = ["faucet", "gifts", ...Array.from({ length: bots }, (_, i) => botKeyName(i + 1))];
  const extra: MissingKeys["extra"] = [];
  for (const name of names) {
    if (existsSync(keyFile(dir, name))) continue;
    const key = generatePrivateKey();
    ownerOnly = writeSecretFile(keyFile(dir, name), `${key}\n`).ownerOnly && ownerOnly;
    extra.push({ name, address: addressOf(key) });
  }
  return { core: made?.addresses ?? null, extra, ownerOnly };
}

export function missingKeyLines(dir: string, added: MissingKeys): string[] {
  const { core, extra, ownerOnly } = added;
  if (core === null && extra.length === 0) return [`Every key is already in ${dir}; nothing was added.`];
  return [
    ...(core === null ? [] : keygenLines(dir, core, ownerOnly)),
    ...(extra.length === 0 ? [] : [`Faucet, gift-wallet and house-bot keys added in ${dir}:`, ...extra.map((k) => `  ${k.name}.key  ${k.address}`)]),
    ...(core === null && !ownerOnly ? ["WARNING: the files could not be limited to the current user; limit them by hand before funding anything."] : []),
    ...(core === null ? ["The keys that were already there are unchanged."] : []),
  ];
}

/** Reads one key. Throws without echoing any of the file's text. */
export function loadLaunchKey(dir: string, role: KeyName): Hex {
  const file = keyFile(dir, role);
  if (!existsSync(file)) throw new Error(`no ${role} key: ${file} does not exist (npm run launch:keygen creates the launch keys)`);
  const text = readFileSync(file, "utf8").trim();
  if (!KEY_PATTERN.test(text)) throw new Error(`the ${role} key file ${file} does not hold a private key`);
  return text as Hex;
}

/** Reads one key and refuses it when it is not the key of the address the deployment recorded for the role. */
export function loadRecordedKey(dir: string, role: LaunchRole, recorded: Address): Hex {
  const key = loadLaunchKey(dir, role);
  const address = addressOf(key);
  if (address.toLowerCase() !== recorded.toLowerCase()) throw new Error(`the ${role} key in ${dir} belongs to ${address}, but the deployment's ${role} is ${recorded}`);
  return key;
}

export function keygenLines(dir: string, addresses: LaunchAddresses, ownerOnly: boolean): string[] {
  return [
    `Launch keys created in ${dir}:`,
    ...LAUNCH_ROLES.map((role) => `  ${role}.key  ${addresses[role]}`),
    ...(ownerOnly ? [] : ["WARNING: the files could not be limited to the current user; limit them by hand before funding anything."]),
    "The hosted server needs the relayer key only (npm run launch:env writes it into the server's env file).",
    "Keep the operator, compliance and treasury keys off the server. Back all four up: no role can be moved to another key after the deployment.",
  ];
}
