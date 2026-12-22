import { loadConfig, type ServerConfig } from "../src/config";
import { createDb, migrate } from "../src/db";
import type { Db } from "../src/db/types";

export const TEST_ORIGIN = "http://localhost:3000";

export function testConfig(): ServerConfig {
  return loadConfig({ DATABASE_URL: "pglite:memory", WEB_ORIGIN: TEST_ORIGIN, TELCOIN_NETWORK: "mainnet" });
}

/** A fresh, migrated in-memory database. */
export async function freshDb(): Promise<Db> {
  const db = createDb("pglite:memory");
  await migrate(db);
  return db;
}

export const addr = (i: number): `0x${string}` => `0x${i.toString(16).padStart(40, "0")}`;
