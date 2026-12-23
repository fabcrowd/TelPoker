// The private dashboard at telcoinpoker.com/admin (web/next.config.ts and infra/Caddyfile forward it here). Every request except
// the health check needs the operator's password. It reads the database, the server's public routes and balances on the chain. The one thing it can do is give
// test TEL to a registered player (gifts.ts).
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import Fastify, { LogController, type FastifyInstance, type FastifyServerOptions } from "fastify";
import { ADIRI_DISPLAY_UNIT, parseUnitAmount } from "@telcoinpoker/shared";
import { z } from "zod";
import type { Db } from "../db/types";
import { SCRIPT, STYLE } from "./assets";
import type { BalanceReader } from "./balances";
import { GiftError, type Gifts } from "./gifts";
import { dashboard, giftPage, type GiftSummary, type Snapshot } from "./page";
import { adminQueries } from "./queries";
import { readServerStatus, type ServerStatus } from "./serverStatus";

export interface AdminAppDeps {
  db: Db;
  password: string;
  serverUrl: string;
  houseBots: ReadonlySet<string>;
  /** Omitted when balances are not shown. */
  balances?: BalanceReader;
  /** Omitted when giving chips is off. `webOrigin` is the only page that may send the form. */
  gifting?: { gifts: Gifts; webOrigin: string };
  logger?: FastifyServerOptions["logger"];
  /** Replaces the call to the game server (tests). */
  serverStatus?: () => Promise<ServerStatus>;
}

/** Where the site serves the dashboard. */
const BASE = "/admin";
const MAX_SEARCH = 64;
const MAX_PAGE = 100_000;
const BODY_LIMIT_BYTES = 1024;
const addressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform((a) => a.toLowerCase());
const giftBody = z.object({ id: z.uuid(), chips: z.string().max(30) });
const HEADERS = {
  "content-security-policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  // Not no-referrer: a browser then sends "Origin: null" with the form, and the origin is what proves that the form is ours.
  "referrer-policy": "same-origin",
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

export function buildAdminApp({ db, password, serverUrl, houseBots, balances, gifting, logger, serverStatus }: AdminAppDeps): FastifyInstance {
  const app = Fastify({
    logger: logger ?? false,
    bodyLimit: BODY_LIMIT_BYTES,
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

  app.removeAllContentTypeParsers();
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))));

  // The error's own text can name the database's host and tables.
  app.setErrorHandler((error, _req, reply) => {
    const code = (error as { statusCode?: number }).statusCode ?? 500;
    if (code >= 500) app.log.error({ reason: error instanceof Error ? error.message : "unknown" }, "a dashboard request failed");
    return reply.code(code).type("text/plain").send(code >= 500 ? "Something went wrong. Nothing more is known here; see the log." : "Invalid request.");
  });

  const giftSummary = async (address: string | null): Promise<GiftSummary | null> => {
    if (gifting === undefined) return null;
    const { gifts } = gifting;
    void gifts.settle(); // not waited for: the page's next refresh shows what it found
    const [balanceWei, rows] = await Promise.all([gifts.balance(), gifts.list(address).catch(() => null)]);
    return { address: gifts.address, balanceWei, rows };
  };

  const readData = async (search: string, page: number): Promise<Snapshot["data"]> => {
    try {
      const [totals, found, players, claims, days] = await Promise.all([queries.totals(), queries.playerCount(search), queries.players(search, page), queries.claims(), queries.days()]);
      return { totals, found, players, claims, days };
    } catch (error) {
      app.log.error({ reason: error instanceof Error ? error.message : "unknown" }, "the dashboard could not read the database");
      return null;
    }
  };

  app.get(BASE, async (req, reply) => {
    const query = z.object({ q: z.string().trim().max(MAX_SEARCH).default(""), page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1) }).safeParse(req.query);
    if (!query.success) return reply.code(400).type("text/plain").send("Invalid search.");
    const { q: search, page } = query.data;
    const [server, data, gifts] = await Promise.all([status(), readData(search, page), giftSummary(null)]);
    const held = (await balances?.((data?.players ?? []).map((p) => p.address))) ?? new Map();
    return reply.type("text/html; charset=utf-8").send(dashboard({ at: new Date(), search, page, server, data, houseBots, held, gifts }));
  });

  if (gifting !== undefined) {
    const { gifts, webOrigin } = gifting;
    const showGift = async (address: string, error: string | null): Promise<string | null> => {
      const player = (await queries.players(address)).find((p) => p.address === address);
      const [held, summary] = await Promise.all([balances?.([address]), giftSummary(address)]);
      if (player === undefined || summary === null) return null;
      return giftPage({ player, held: held?.get(address), gifts: summary, formId: randomUUID(), error });
    };
    const target = (query: unknown): string | null => z.object({ to: addressSchema }).safeParse(query).data?.to ?? null;

    app.get(`${BASE}/gift`, async (req, reply) => {
      const to = target(req.query);
      const page = to === null ? null : await showGift(to, null);
      if (page === null) return reply.code(404).type("text/plain").send("No such player.");
      return reply.type("text/html; charset=utf-8").send(page);
    });

    app.post(`${BASE}/gift`, async (req, reply) => {
      // The browser adds the password to a form of any site, so the password alone does not show that the operator meant it.
      if (req.headers.origin !== webOrigin) return reply.code(403).type("text/plain").send("Forbidden.");
      const to = target(req.query);
      const body = giftBody.safeParse(req.body);
      if (to === null || !body.success) return reply.code(400).type("text/plain").send("Invalid form.");
      const refuse = async (reason: string) => reply.code(422).type("text/html; charset=utf-8").send((await showGift(to, reason)) ?? reason);
      const parsed = parseUnitAmount(body.data.chips, ADIRI_DISPLAY_UNIT);
      if (!parsed.ok) return refuse("Enter a number of chips, such as 50,000.");
      try {
        await gifts.give({ id: body.data.id, address: to, amountWei: parsed.wei });
      } catch (error) {
        if (error instanceof GiftError) return refuse(error.message);
        app.log.error({ reason: error instanceof Error ? error.message : "unknown" }, "a gift of chips failed");
        return refuse("Something went wrong. Look at the list below before you try again.");
      }
      return reply.redirect(`${BASE}/gift?to=${to}`, 303);
    });
  }

  app.get(`${BASE}/style.css`, async (_req, reply) => reply.type("text/css; charset=utf-8").send(STYLE));
  app.get(`${BASE}/app.js`, async (_req, reply) => reply.type("text/javascript; charset=utf-8").send(SCRIPT));
  app.get("/healthz", async () => ({ ok: true }));
  return app;
}
