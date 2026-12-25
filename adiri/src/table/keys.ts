import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { z } from "zod";
import { redactKey } from "../signer.js";

const keySchema = z.string().regex(/^0x[0-9a-fA-F]{64}$/);

const runKeysSchema = z.object({
  runId: z.string().regex(/^[0-9A-Za-z-]+$/),
  relayer: keySchema,
  treasury: keySchema,
  players: z.array(z.object({ wallet: keySchema, session: keySchema })).min(1),
});

/** Every key a run generates. The test key is not here: it lives in its own file (src/key.ts). */
export interface RunKeys {
  runId: string;
  relayer: Hex;
  treasury: Hex;
  players: { wallet: Hex; session: Hex }[];
}

/** Outside the repo, next to the test key, so a crashed real run can still sweep its TEL back. */
export function defaultRunDir(home: string = homedir()): string {
  return join(home, ".telcoinpoker", "table-runs");
}

/** The open table's server database for a run: on disk next to the key file, so profiles survive a restart and `--resume`. */
export function runDatabaseDir(runId: string, dir: string = defaultRunDir()): string {
  return join(dir, `${runId}.db`);
}

function fileFor(runId: string, dir: string): string {
  return join(dir, `${runId}.json`);
}

/** The most player keys of one run: the new-player proof's newcomer, twenty house bots, faucet and second wallet. */
export const MAX_RUN_PLAYERS = 23;

/** Generates fresh keys and writes them (owner-only) before anything is funded. Never prints them. */
export function generateRunKeys(playerCount: number, dir: string = defaultRunDir(), now: Date = new Date()): RunKeys {
  if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > MAX_RUN_PLAYERS) throw new Error(`a run needs 2 to ${MAX_RUN_PLAYERS} players`);
  const runId = now.toISOString().replace(/[:.]/g, "-");
  const keys: RunKeys = {
    runId,
    relayer: generatePrivateKey(),
    treasury: generatePrivateKey(),
    players: Array.from({ length: playerCount }, () => ({ wallet: generatePrivateKey(), session: generatePrivateKey() })),
  };
  mkdirSync(dir, { recursive: true });
  writeFileSync(fileFor(runId, dir), `${JSON.stringify(keys, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  return keys;
}

export function loadRunKeys(runId: string, dir: string = defaultRunDir()): RunKeys {
  const parsed = runKeysSchema.parse(JSON.parse(readFileSync(fileFor(runId, dir), "utf8")));
  return {
    runId: parsed.runId,
    relayer: parsed.relayer as Hex,
    treasury: parsed.treasury as Hex,
    players: parsed.players.map((p) => ({ wallet: p.wallet as Hex, session: p.session as Hex })),
  };
}

/** Every secret of the run, for redaction and for the results writer's key check. */
export function allSecrets(keys: RunKeys): Hex[] {
  return [keys.relayer, keys.treasury, ...keys.players.flatMap((p) => [p.wallet, p.session])];
}

export function redactAll(text: string, secrets: readonly Hex[]): string {
  return secrets.reduce((acc, key) => redactKey(acc, key), text);
}

export function addressOf(key: Hex): Address {
  return privateKeyToAccount(key).address;
}
