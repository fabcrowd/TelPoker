// The private dashboard. It listens where only the operator can reach it (infra/docker-compose.yml: the host's loopback,
// opened through SSH), so it has no login. It reads the database and the server's public routes and can change nothing.
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { z } from "zod";
import type { Db } from "../db/types";
import { SCRIPT, STYLE } from "./assets";
import { dashboard, type Snapshot } from "./page";
import { adminQueries } from "./queries";
import { readServerStatus, type ServerStatus } from "./serverStatus";

export interface AdminAppDeps {
  db: Db;
  port: number;
  serverUrl: string;
  houseBots: ReadonlySet<string>;
  logger?: FastifyServerOptions["logger"];
  /** Replaces the call to the game server (tests). */
  serverStatus?: () => Promise<ServerStatus>;
}

const MAX_SEARCH = 64;
const HEADERS = {
  "content-security-policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
} as const;

export function buildAdminApp({ db, port, serverUrl, houseBots, logger, serverStatus }: AdminAppDeps): FastifyInstance {
  const app = Fastify({
    logger: logger ?? false,
    // A request line would hold the searched name or wallet, again at every refresh.
    disableRequestLogging: true,
  });
  const queries = adminQueries(db, houseBots);
  const status = serverStatus ?? (() => readServerStatus(serverUrl));
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);

  app.addHook("onRequest", async (req, reply) => {
    reply.headers(HEADERS);
    // A web page that points its own name at 127.0.0.1 (DNS rebinding) would otherwise read the dashboard through the tunnel.
    if (!hosts.has(req.headers.host ?? "")) return reply.code(403).type("text/plain").send("Forbidden.");
  });

  const readData = async (search: string): Promise<Snapshot["data"]> => {
    try {
      const [totals, players, claims, days] = await Promise.all([queries.totals(), queries.players(search), queries.claims(), queries.days()]);
      return { totals, players, claims, days };
    } catch (error) {
      app.log.error({ reason: error instanceof Error ? error.message : "unknown" }, "the dashboard could not read the database");
      return null;
    }
  };

  app.get("/", async (req, reply) => {
    const query = z.object({ q: z.string().trim().max(MAX_SEARCH).default("") }).safeParse(req.query);
    if (!query.success) return reply.code(400).type("text/plain").send("Invalid search.");
    const search = query.data.q;
    const [server, data] = await Promise.all([status(), readData(search)]);
    return reply.type("text/html; charset=utf-8").send(dashboard({ at: new Date(), search, server, data, houseBots }));
  });
  app.get("/style.css", async (_req, reply) => reply.type("text/css; charset=utf-8").send(STYLE));
  app.get("/app.js", async (_req, reply) => reply.type("text/javascript; charset=utf-8").send(SCRIPT));
  app.get("/healthz", async () => ({ ok: true }));
  return app;
}
