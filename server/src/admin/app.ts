// The private dashboard at telcoinpoker.com/admin (web/next.config.ts and infra/Caddyfile forward it here). Every request except
// the health check needs the operator's password. It reads the database and the server's public routes and can change nothing.
import { createHash, timingSafeEqual } from "node:crypto";
import Fastify, { LogController, type FastifyInstance, type FastifyServerOptions } from "fastify";
import { z } from "zod";
import type { Db } from "../db/types";
import { SCRIPT, STYLE } from "./assets";
import { dashboard, type Snapshot } from "./page";
import { adminQueries } from "./queries";
import { readServerStatus, type ServerStatus } from "./serverStatus";

export interface AdminAppDeps {
  db: Db;
  password: string;
  serverUrl: string;
  houseBots: ReadonlySet<string>;
  logger?: FastifyServerOptions["logger"];
  /** Replaces the call to the game server (tests). */
  serverStatus?: () => Promise<ServerStatus>;
}

/** Where the site serves the dashboard. */
const BASE = "/admin";
const MAX_SEARCH = 64;
const HEADERS = {
  "content-security-policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
  "x-robots-tag": "noindex",
} as const;

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();

/** HTTP Basic: the browser asks for the password and sends it again by itself. The user name is ignored. */
function sentPassword(header: string | undefined): string | null {
  const encoded = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(header ?? "")?.[1];
  if (encoded === undefined) return null;
  const pair = Buffer.from(encoded, "base64").toString("utf8");
  const colon = pair.indexOf(":");
  return colon < 0 ? null : pair.slice(colon + 1);
}

export function buildAdminApp({ db, password, serverUrl, houseBots, logger, serverStatus }: AdminAppDeps): FastifyInstance {
  const app = Fastify({
    logger: logger ?? false,
    // A request line would hold the searched name or wallet, again at every refresh.
    logController: new LogController({ disableRequestLogging: true }),
  });
  const queries = adminQueries(db, houseBots);
  const status = serverStatus ?? (() => readServerStatus(serverUrl));
  const expected = digest(password);

  app.addHook("onRequest", async (req, reply) => {
    reply.headers(HEADERS);
    if (req.routeOptions.url === "/healthz") return;
    const sent = sentPassword(req.headers.authorization);
    if (sent !== null && timingSafeEqual(digest(sent), expected)) return;
    return reply.code(401).header("www-authenticate", 'Basic realm="TelcoinPoker admin", charset="UTF-8"').type("text/plain").send("Password required.");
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

  app.get(BASE, async (req, reply) => {
    const query = z.object({ q: z.string().trim().max(MAX_SEARCH).default("") }).safeParse(req.query);
    if (!query.success) return reply.code(400).type("text/plain").send("Invalid search.");
    const search = query.data.q;
    const [server, data] = await Promise.all([status(), readData(search)]);
    return reply.type("text/html; charset=utf-8").send(dashboard({ at: new Date(), search, server, data, houseBots }));
  });
  app.get(`${BASE}/style.css`, async (_req, reply) => reply.type("text/css; charset=utf-8").send(STYLE));
  app.get(`${BASE}/app.js`, async (_req, reply) => reply.type("text/javascript; charset=utf-8").send(SCRIPT));
  app.get("/healthz", async () => ({ ok: true }));
  return app;
}
