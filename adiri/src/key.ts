import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";

export const KEY_ENV_NAME = "ADIRI_TEST_PRIVATE_KEY";
const KEY_PATTERN = /^0x[0-9a-fA-F]{64}$/;

/** Outside the repo on purpose: the repo is not under git, so an ignore file would protect nothing. */
export function defaultKeyFile(home: string = homedir()): string {
  return join(home, ".telcoinpoker", "adiri-test-key.env");
}

function parseKeyText(text: string): Hex | undefined {
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*ADIRI_TEST_PRIVATE_KEY\s*=\s*(\S+)\s*$/.exec(line);
    if (match?.[1] !== undefined) return KEY_PATTERN.test(match[1]) ? (match[1] as Hex) : undefined;
  }
  return undefined;
}

/** Env var first, then the key file. Throws without echoing any key text. */
export function loadTestKey(
  env: Record<string, string | undefined> = process.env,
  file: string = defaultKeyFile(),
): Hex {
  const fromEnv = env[KEY_ENV_NAME]?.trim();
  if (fromEnv) {
    if (!KEY_PATTERN.test(fromEnv)) throw new Error(`${KEY_ENV_NAME} is not a 0x-prefixed 32-byte hex key`);
    return fromEnv as Hex;
  }
  if (!existsSync(file)) throw new Error(`No test key: set ${KEY_ENV_NAME} or run npm run adiri:keygen (file ${file})`);
  const key = parseKeyText(readFileSync(file, "utf8"));
  if (key === undefined) throw new Error(`Key file ${file} has no valid ${KEY_ENV_NAME} line`);
  return key;
}

/** Creates the folder and key file if absent. Refuses to overwrite an existing key. Returns the address only. */
export function createKeyFile(file: string = defaultKeyFile()): Address {
  if (existsSync(file)) throw new Error(`Refusing to overwrite the existing key file ${file}`);
  mkdirSync(dirname(file), { recursive: true });
  const key = generatePrivateKey();
  writeFileSync(file, `${KEY_ENV_NAME}=${key}\n`, { flag: "wx", mode: 0o600 });
  return privateKeyToAccount(key).address;
}

export function addressOfKeyFile(file: string = defaultKeyFile()): Address {
  return privateKeyToAccount(loadTestKey({}, file)).address;
}
