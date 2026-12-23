// GET /healthz (the process is up) and GET /readyz (it can serve). Public: they hold nothing secret.
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/types";
import type { FaucetService } from "../faucet/service";
import { safeReason } from "../table/types";

export type TableHealthState = "running" | "halted" | "stopping";

export interface TableHealth {
  tables(): { table: number; state: TableHealthState }[];
  /** The balance is null until the first read succeeds. */
  relayer(): { address: string; balanceWei: bigint | null; low: boolean };
}

const DB_LIMIT_MS = 2_000;
const READY_LIMIT = { max: 120, timeWindow: "1 minute" } as const;

/** Rejects when `work` fails or does not answer in time. */
async function within<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${DB_LIMIT_MS} ms`)), DB_LIMIT_MS);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

export function registerHealthRoutes(app: FastifyInstance, db: Db, health: TableHealth | undefined, faucet: FaucetService | null): void {
  app.get("/healthz", { config: { rateLimit: false } }, async () => ({ ok: true }));

  app.get("/readyz", { config: { rateLimit: READY_LIMIT } }, async (req, reply) => {
    const database = await within(db.query("select 1")).then(
      () => true,
      (error: unknown) => {
        req.log.warn({ reason: safeReason(error) }, "readiness: the database did not answer");
        return false;
      },
    );
    const tables = health?.tables() ?? [];
    const relayer = health?.relayer();
    const ok = database && tables.every((t) => t.state !== "halted");
    // Reported only: an empty or unreachable faucet never makes the server unready.
    const funds = faucet ? await within(faucet.health()).catch(() => null) : null;
    return reply.code(ok ? 200 : 503).send({
      ok,
      database,
      tables,
      relayerAddress: relayer?.address ?? null,
      relayerBalanceWei: relayer?.balanceWei?.toString() ?? null,
      relayerLow: relayer?.low ?? false,
      ...(funds ? { faucetAddress: funds.address, faucetBalanceWei: funds.balanceWei?.toString() ?? null } : {}),
    });
  });
}
