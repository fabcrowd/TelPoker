import pg from "pg";
import type { Db } from "./types";

type Queryable = Pick<pg.Pool | pg.PoolClient, "query">;

export interface DbLogger {
  error(obj: object, msg: string): void;
}

/** Longest wait for a connection: a login, or a free place in a full pool. */
const CONNECT_TIMEOUT_MS = 5_000;
/** Postgres itself cancels a statement that runs this long. */
const STATEMENT_TIMEOUT_MS = 15_000;
/** For a server that does not answer at all. Longer than the statement timeout, so a live server reports its own error first. */
const QUERY_TIMEOUT_MS = 20_000;

/** The JSON line format of main.ts, which creates the database before any other logger exists. */
const stderrLogger: DbLogger = {
  error: (obj, msg) => void process.stderr.write(`${JSON.stringify({ level: "error", msg, ...obj })}\n`),
};

function wrap(q: Queryable, transaction: Db["transaction"], close: Db["close"]): Db {
  return {
    async query<T>(sql: string, params?: unknown[]): Promise<T[]> {
      const res = await q.query(sql, params);
      return res.rows as T[];
    },
    async exec(sql: string): Promise<void> {
      await q.query(sql);
    },
    transaction,
    close,
  };
}

export function createPgDb(connectionString: string, logger: DbLogger = stderrLogger): Db {
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  });
  // A dropped connection is an `error` event, and Node exits when nobody listens. Log the message only: the error carries the client.
  const onDrop = (error: Error): void => logger.error({ reason: error.message }, "database connection lost");
  pool.on("error", onDrop);
  return wrap(
    pool,
    async (fn) => {
      const client = await pool.connect();
      // The pool listens only while the client is idle.
      client.on("error", onDrop);
      let broken: Error | undefined;
      const tx: Db = wrap(client, (inner) => inner(tx), async () => undefined);
      try {
        await client.query("begin");
        const result = await fn(tx);
        await client.query("commit");
        return result;
      } catch (err) {
        await client.query("rollback").catch((error: Error) => {
          broken = error;
        });
        throw err;
      } finally {
        // With an error the pool closes the connection: one that could not roll back may still be stuck in the transaction.
        client.release(broken);
        client.removeListener("error", onDrop);
      }
    },
    () => pool.end(),
  );
}
