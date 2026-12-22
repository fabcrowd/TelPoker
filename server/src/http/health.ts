// GET /healthz (the process is up) and GET /readyz (it can serve). Public: they hold nothing secret.
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/types";
import { safeReason } from "../table/types";

export type TableHealthState = "running" | "halted" | "stopping";

export interface TableHealth {
  tables(): { table: number; state: TableHealthState }[];
  /** The balance is null until the first read succeeds. */
  relayer(): { address: string; balanceWei: bigint | null; low: boolean };
}

const DB_LIMIT_MS = 2_000;
const READY_LIMIT = { max: 120, timeWindow: "1 minute" } as const;

/** Rejects when the database fails or does not answer in time. */
async function pingDb(db: Db): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${DB_LIMIT_MS} ms`)), DB_LIMIT_MS);
  });
  try {
    await Promise.race([db.query("select 1"), limit]);
  } finally {
    clearTimeout(timer);
  }
}

export function registerHealthRoutes(app: FastifyInstance, db: Db, health: TableHealth | undefined): void {
  app.get("/healthz", { config: { rateLimit: false } }, async () => ({ ok: true }));

  app.get("/readyz", { config: { rateLimit: READY_LIMIT } }, async (req, reply) => {
    const database = await pingDb(db).then(
      () => true,
      (error: unknown) => {
        req.log.warn({ reason: safeReason(error) }, "readiness: the database did not answer");
        return false;
      },
    );
    const tables = health?.tables() ?? [];
    const relayer = health?.relayer();
    const ok = database && tables.every((t) => t.state !== "halted");
    return reply.code(ok ? 200 : 503).send({
      ok,
      database,
      tables,
      relayerAddress: relayer?.address ?? null,
      relayerBalanceWei: relayer?.balanceWei?.toString() ?? null,
      relayerLow: relayer?.low ?? false,
    });
  });
}
