import { createPgDb } from "./pg";
import { createPgliteDb } from "./pglite";
import type { Db } from "./types";

export type { Db } from "./types";
export { migrate } from "./migrate";

const PGLITE_PREFIX = "pglite:";

/** postgres://... uses a pg Pool. pglite:memory or pglite:<dir> uses PGlite (config.ts refuses it in production). */
export function createDb(databaseUrl: string): Db {
  if (databaseUrl.startsWith(PGLITE_PREFIX)) {
    const target = databaseUrl.slice(PGLITE_PREFIX.length);
    return createPgliteDb(target === "memory" ? undefined : target);
  }
  return createPgDb(databaseUrl);
}
