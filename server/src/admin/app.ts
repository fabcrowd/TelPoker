// The private dashboard at telcoinpoker.com/admin (web/next.config.ts and infra/Caddyfile forward it here). Every request except
// the health check needs the operator's password or, with a pass contract, a wallet that holds an admin pass (pass/; then the
// sign-in routes and the style are open too). It reads the database, the server's public routes and balances on the chain. Of its own it can do one thing: give
// test TEL to a registered player (gifts.ts). Page modules add their pages here, and their actions through postAction.
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import Fastify, { LogController, type FastifyInstance, type FastifyRequest, type FastifyServerOptions } from "fastify";
import { ADIRI_DISPLAY_UNIT, parseUnitAmount, type TelcoinNetwork } from "@telcoinpoker/shared";
import { z } from "zod";
import type { Db } from "../db/types";
import type { AdminActions } from "./actions";
import { SCRIPT, STYLE } from "./assets";
import type { BalanceReader } from "./balances";
import type { AdminContext, PageModule } from "./context";
import { nextGameLine } from "./events/page";
import { readGames } from "./events/read";
import { GiftError, type Gifts } from "./gifts";
import { NAV_MORE, navMore } from "./layout";
import { dashboard, giftPage, type GiftSummary, type Snapshot } from "./page";
import { checkSession, cookieToken, type Access } from "./pass/access";
import type { PassReader } from "./pass/chain";
import { createPassHolders } from "./pass/list";
import { unreadablePage } from "./pass/pages";
import { OPEN_ROUTES, registerPassRoutes } from "./pass/routes";
import { AdminSessions } from "./pass/sessions";
import { adminQueries } from "./queries";
import type { TableNumbers } from "./tables";
import { readServerStatus, type ServerStatus } from "./serverStatus";

export interface AdminAppDeps {
  db: Db;
  /** Omitted or empty: any user name is accepted. */
  username?: string;
  /** Empty: no password gets in, and only pass holders do. */
  password: string;
  /** Omitted when there is no pass contract. `db` may write; `network` is the public one, for the person's wallet. */
  adminPass?: { reader: PassReader; address: string; network: TelcoinNetwork; webOrigin: string; db: Db };
  serverUrl: string;
  houseBots: ReadonlySet<string>;
  /** TABLE_NUMBERS; omitted when no table is replaced. */
  tableNumbers?: TableNumbers;
  /** Omitted when balances are not shown. */
  balances?: BalanceReader;
  /** Omitted when giving chips is off. `webOrigin` is the only page that may send the form. */
  gifting?: { gifts: Gifts; webOrigin: string };
  /** Omitted when actions are off. `webOrigin` is the only page that may send their forms. */
  actions?: { log: AdminActions; webOrigin: string };
  /** Omitted when a player's chain state is not shown. */
  playerChain?: AdminContext["playerChain"];
  /** Omitted when the contracts' holdings are not shown. */
  systemChips?: AdminContext["systemChips"];
  modules?: readonly PageModule[];
  logger?: FastifyServerOptions["logger"];
  now?: () => number;
  /** Replaces the call to the game server (tests). */
  serverStatus?: () => Promise<ServerStatus>;
}

/** Where the site serves the dashboard. */
const BASE = "/admin";
const OPERATOR_NAME_MAX = 64;
/**
 * Wrong tries counted over everybody, because behind two proxies an address proves little. The same wrong login counts once:
 * a page left open with an old password repeats it at every refresh.
 */
const WRONG_TRIES = 20;
const WRONG_WINDOW_MS = 10 * 60_000;
const MAX_SEARCH = 64;
const MAX_PAGE = 100_000;
const BODY_LIMIT_BYTES = 4096;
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

/** HTTP Basic: the browser asks for the password and sends it again by itself. */
function sentLogin(header: string | undefined): { username: string; password: string } | null {
  const encoded = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(header ?? "")?.[1];
  if (encoded === undefined) return null;
  const pair = Buffer.from(encoded, "base64").toString("utf8");
  const colon = pair.indexOf(":");
  return colon < 0 ? null : { username: pair.slice(0, colon), password: pair.slice(colon + 1) };
}

const sentFrom = (req: FastifyRequest, origin: string | null): boolean => origin !== null && req.headers.origin === origin;

export interface ActionRoute<S extends z.ZodType> {
  /** The full path, such as /admin/players/note. */
  path: string;
  /** The form's fields. Every action form carries a hidden `id` (a uuid) for AdminActions.run. */
  body: S;
  /** Does the work through ctx.actions.run and gives the path to send the browser to. */
  handle(req: FastifyRequest, data: z.output<S>): Promise<string>;
}

/** Every operator action of a page module goes through here. Without actions the route does not exist. */
export function postAction<S extends z.ZodType>(app: FastifyInstance, ctx: AdminContext, { path, body, handle }: ActionRoute<S>): void {
  if (ctx.actions === null) return;
  app.post(path, async (req, reply) => {
    // As with the gift form: the browser adds the password to a form of any site.
    if (!sentFrom(req, ctx.webOrigin)) return reply.code(403).type("text/plain").send("Forbidden.");
    const data = body.safeParse(req.body);
    if (!data.success) return reply.code(400).type("text/plain").send("Invalid form.");
    return reply.redirect(await handle(req, data.data), 303);
  });
}

export function buildAdminApp({ db, username = "", password, adminPass, serverUrl,houseBots, tableNumbers = new Map(), balances, gifting, actions, playerChain, systemChips, modules = [], logger, now = Date.now, serverStatus }: AdminAppDeps): FastifyInstance {
  const app = Fastify({
    logger: logger ?? false,
    bodyLimit: BODY_LIMIT_BYTES,
    // A request line would hold the searched name or wallet, again at every refresh.
    logController: new LogController({ disableRequestLogging: true }),
  });
  const queries = adminQueries(db, houseBots);
  const status = serverStatus ?? (() => readServerStatus(serverUrl));
  const expected = digest(password);
  const expectedName = digest(username);
  const wrong = new Map<string, number>();
  const sessions = adminPass === undefined ? null : new AdminSessions(adminPass.db);
  /** The requests that a wallet's session let in, with the wallet. */
  const wallets = new WeakMap<FastifyRequest, string>();
  // A password login is marked as one: with no ADMIN_USERNAME it may choose a wallet's address as its name, and a name
  // of any length, which is why it is cut.
  const operator = (req: FastifyRequest): string => wallets.get(req) ?? `password:${(sentLogin(req.headers.authorization)?.username || "operator").slice(0, OPERATOR_NAME_MAX)}`;
  const holders = adminPass === undefined ? null : createPassHolders(adminPass.reader, now, (reason) => app.log.error({ reason }, "the admin pass holders could not be read"));

  /** What the request's session cookie says; "out" without one. Sessions that cannot be read do not stop the password. */
  const cookieAccess = async (req: FastifyRequest): Promise<Access> => {
    const token = cookieToken(req.headers.cookie);
    if (sessions === null || holders === null || token === null) return { state: "out" };
    try {
      return await checkSession(sessions, holders, token, now());
    } catch (error) {
      app.log.error({ reason: error instanceof Error ? error.message : "unknown" }, "a dashboard session could not be checked");
      return { state: "unknown" };
    }
  };

  app.addHook("onRequest", async (req, reply) => {
    reply.headers(HEADERS);
    const url = req.routeOptions.url;
    if (url === "/healthz") return;
    if (adminPass !== undefined && url !== undefined && OPEN_ROUTES.has(url)) return;
    // /admin?password=1 asks for the password. It is /admin itself because a browser sends a password, unasked, only to
    // paths below the one that asked for it.
    const passwordLink = adminPass !== undefined && password !== "" && url === BASE && req.method === "GET" && (req.query as Record<string, unknown>).password !== undefined;
    // The session comes first: a browser may also send a password it remembers, and neither a wrong one, with the lockout it
    // counts into, nor a right one, which would take the wallet's name off the log, may replace a wallet's session.
    const access = await cookieAccess(req);
    if (access.state === "in") {
      wallets.set(req, access.address);
      return passwordLink ? reply.redirect(BASE, 303) : undefined;
    }
    const sent = password === "" ? null : sentLogin(req.headers.authorization);
    if (sent !== null) {
      for (const [login, at] of wrong) if (now() - at >= WRONG_WINDOW_MS) wrong.delete(login);
      // The right login is refused too, or the answer would still tell a guesser which one it is.
      if (wrong.size >= WRONG_TRIES) return reply.code(429).type("text/plain").send("Too many wrong tries. Wait 10 minutes.");
      const passwordOk = timingSafeEqual(digest(sent.password), expected);
      const nameOk = username === "" || timingSafeEqual(digest(sent.username), expectedName);
      if (passwordOk && nameOk) return passwordLink ? reply.redirect(BASE, 303) : undefined;
      wrong.set(digest(`${sent.username}:${sent.password}`).toString("hex"), now());
    }
    if (adminPass !== undefined && !passwordLink) {
      if (access.state === "unknown") return reply.code(503).type("text/html; charset=utf-8").send(unreadablePage(password !== ""));
      if (req.method === "GET" && (req.headers.accept ?? "").includes("text/html")) return reply.redirect(`${BASE}/login`, 303);
    }
    if (password === "") return reply.code(401).type("text/plain").send("Sign in required.");
    return reply.code(401).header("www-authenticate", 'Basic realm="TelcoinPoker admin", charset="UTF-8"').type("text/plain").send("Password required.");
  });

  if (adminPass !== undefined) {
    app.addHook("onSend", async (req, reply, payload) => {
      if (typeof payload !== "string" || !String(reply.getHeader("content-type")).startsWith("text/html")) return payload;
      const more = navMore({ onAdmins: req.routeOptions.url?.startsWith(`${BASE}/admins`) === true, who: operator(req), wallet: wallets.has(req) });
      return payload.replace(NAV_MORE, () => more);
    });
  }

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
    const games = readGames(db, now(), (error) => app.log.error({ reason: error instanceof Error ? error.message : "unknown" }, "the dashboard could not read the games"));
    const [server, data, gifts] = await Promise.all([status(), readData(search, page), giftSummary(null)]);
    const held = (await balances?.((data?.players ?? []).map((p) => p.address))) ?? new Map();
    const nextGame = nextGameLine(await games, now(), tableNumbers);
    return reply.type("text/html; charset=utf-8").send(dashboard({ at: new Date(), search, page, server, data, houseBots, held, gifts, nextGame, tableNumbers }));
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
      if (!sentFrom(req, webOrigin)) return reply.code(403).type("text/plain").send("Forbidden.");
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
  if (adminPass !== undefined && sessions !== null && holders !== null) {
    const { webOrigin, network } = adminPass;
    registerPassRoutes(app, { holders, sessions, webOrigin, chainId: network.chainId, hasPassword: password !== "", now });
  }

  const ctx: AdminContext = {
    db,
    queries,
    houseBots,
    tableNumbers,
    balances,
    playerChain,
    systemChips,
    status,
    now,
    actions: actions?.log ?? null,
    webOrigin: actions?.webOrigin ?? null,
    operator,
    adminPass: adminPass && { reader: adminPass.reader, address: adminPass.address, network: adminPass.network },
  };
  for (const module of modules) module(app, ctx);
  return app;
}
