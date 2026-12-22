import { PGlite } from "@electric-sql/pglite";
import type { Db } from "./types";

type Queryable = Pick<PGlite, "query" | "exec">;

function wrap(q: Queryable, transaction: Db["transaction"], close: Db["close"]): Db {
  return {
    async query<T>(sql: string, params?: unknown[]): Promise<T[]> {
      const res = await q.query<T>(sql, params);
      return res.rows;
    },
    async exec(sql: string): Promise<void> {
      await q.exec(sql);
    },
    transaction,
    close,
  };
}

/** dataDir undefined gives an in-memory database. Dev and test only. */
export function createPgliteDb(dataDir?: string): Db {
  const lite = new PGlite(dataDir);
  return wrap(
    lite,
    (fn) =>
      lite.transaction((t) => {
        const tx: Db = wrap(t, (inner) => inner(tx), async () => undefined);
        return fn(tx);
      }),
    () => lite.close(),
  );
}
