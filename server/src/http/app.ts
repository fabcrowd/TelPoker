import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import websocket from "@fastify/websocket";
import {
  holdsSeat,
  isPortraitCode,
  LEADERBOARD_METRICS,
  MAX_CLIENT_FRAME_BYTES,
  MAX_PORTRAIT_CODE_LENGTH,
  STATS_PERIODS,
  validateUsername,
  type ApiErrorCode,
  type ApiMeta,
  type ApiResponse,
  type EventView,
  type FaucetDirectView,
  type LeaderboardEntry,
  type MyAccount,
  type MyHandView,
  type PlayerProfileView,
  type PublicPlayer,
  type RecapView,
  type UsernameAvailability,
} from "@telcoinpoker/shared";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest, type FastifyServerOptions } from "fastify";
import { getAddress, isAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ZodError, z } from "zod";
import { AuthError, createSiweService, type ContractWalletVerifier } from "../auth/siwe";
import { registerChatRoutes } from "../chat/routes";
import { ChatError, ChatService } from "../chat/service";
import type { ServerConfig } from "../config";
import type { Db } from "../db/types";
import { FaucetError, FaucetService, type FaucetLogger } from "../faucet/service";
import { createFaucetWallet, type FaucetWallet } from "../faucet/wallet";
import { authRepo, SESSION_TTL_SECONDS } from "../repos/auth";
import { chatRepo } from "../repos/chat";
import { eventsRepo } from "../repos/events";
import { faucetRepo } from "../repos/faucet";
import { decodeHandCursor, handsRepo } from "../repos/hands";
import { CountryInvalidError, ProfileExistsError, UsernameInvalidError, UsernameTakenError } from "../repos/errors";
import { playersRepo, type PlayerRow } from "../repos/players";
import { allHouseBots, statsRepo } from "../repos/stats";
import { chainFor, DEFAULT_RECEIPT_POLL_MS } from "../table/viemTransport";
import { registerTableRoutes, type TableRoutesDeps } from "../table/ws";
import { clientIp, limitKey } from "./clientAddress";
import { registerEdgeHeaders } from "./edge";
import { registerHealthRoutes, type TableHealth } from "./health";

export interface AppDeps {
  config: ServerConfig;
  db: Db;
  contractWalletVerifier?: ContractWalletVerifier;
  /** Fastify logger. Tests leave it off. */
  logger?: FastifyServerOptions["logger"];
  /** The table service routes (game channel and config); omitted when the service is off. */
  tables?: TableRoutesDeps;
  /** What /readyz reports about the table service; omitted when the service is off. */
  health?: TableHealth;
  /** Replaces the faucet's chain wallet (tests). Used only when config.faucet is set. */
  faucetWallet?: FaucetWallet;
  /** The clock of the faucet's daily caps and of the kept recap (tests). */
  now?: () => Date;
}

const SESSION_COOKIE = "tp_session";
const GLOBAL_LIMIT = { max: 300, timeWindow: "1 minute" } as const;
const AUTH_LIMIT = { max: 10, timeWindow: "1 minute" } as const;
const USERNAME_LIMIT = { max: 30, timeWindow: "1 minute" } as const;
// A patch can read the database once per table and broadcast table state, so it gets less than the global limit.
const PROFILE_PATCH_LIMIT = { max: 30, timeWindow: "1 minute" } as const;
const MY_HANDS_LIMIT = { max: 60, timeWindow: "1 minute" } as const;
const DEFAULT_HANDS_PAGE = 20;
const MAX_HANDS_PAGE = 50;
const MAX_CURSOR_LENGTH = 512;
const DEFAULT_LEADERBOARD_LIMIT = 50;
const MAX_LEADERBOARD_LIMIT = 100;
/** The recap reads a day of hands, so one answer serves every caller for this long. */
const RECAP_KEPT_MS = 30_000;
/** The page, the bot and the lobby ask often; the events change seldom. */
const EVENTS_KEPT_MS = 5_000;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_FIELD_LENGTH = 64;
/** The largest real body is the sign-in: a message of up to MAX_MESSAGE_LENGTH and its signature. */
const BODY_LIMIT_BYTES = 16 * 1024;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const ok = <T>(data: T, meta?: ApiMeta): ApiResponse<T> =>
  meta ? { success: true, data, meta } : { success: true, data };

const fail = (code: ApiErrorCode, message: string): ApiResponse<never> => ({ success: false, error: { code, message } });

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  return schema.parse(value ?? {});
}

const addressSchema = z.string().max(MAX_FIELD_LENGTH).refine((v) => isAddress(v, { strict: false }));
const challengeBody = z.object({ address: addressSchema });
const verifyBody = z.object({
  message: z.string().min(1).max(MAX_MESSAGE_LENGTH),
  signature: z.string().regex(/^0x[0-9a-fA-F]{2,400}$/),
});
const uint = (bits: number) =>
  z
    .string()
    .regex(/^[0-9]{1,78}$/)
    .refine((v) => BigInt(v) < 1n << BigInt(bits));
// Unknown fields are dropped: the claim goes to the signed-in wallet, whatever a body names.
const claimBody = z.object({
  authorization: z
    .object({
      key: z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform((v) => v as Address),
      expiry: uint(64),
      nonce: uint(256),
      deadline: uint(64),
      signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/).transform((v) => v as Hex),
    })
    .optional(),
});
const createProfileBody = z.object({ username: z.string().max(MAX_FIELD_LENGTH), country: z.string().max(MAX_FIELD_LENGTH) });
const patchProfileBody = z.object({
  country: z.string().max(MAX_FIELD_LENGTH).optional(),
  showOnLeaderboards: z.boolean().optional(),
  portrait: z.string().max(MAX_PORTRAIT_CODE_LENGTH).refine(isPortraitCode).nullable().optional(),
});
const myHandsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_HANDS_PAGE).default(DEFAULT_HANDS_PAGE),
  before: z
    .string()
    .max(MAX_CURSOR_LENGTH)
    .transform(decodeHandCursor)
    .refine((cursor) => cursor !== null)
    .optional(),
});
const periodSchema =z.enum(STATS_PERIODS as [string, ...string[]]).default("all");
const periodQuery = z.object({ period: periodSchema });
const leaderboardQuery = z.object({
  metric: z.enum(LEADERBOARD_METRICS as [string, ...string[]]).default("net"),
  period: periodSchema,
  limit: z.coerce.number().int().min(1).max(MAX_LEADERBOARD_LIMIT).default(DEFAULT_LEADERBOARD_LIMIT),
});

const toPublic = (p: PlayerRow, houseBots: ReadonlySet<string>): PublicPlayer => ({
  username: p.username,
  country: p.country,
  portrait: p.portrait,
  memberSince: p.createdAt.toISOString(),
  bot: houseBots.has(p.address.toLowerCase()),
});

const toAccount = (address: string, p: PlayerRow | null, houseBots: ReadonlySet<string>): MyAccount => ({
  address: getAddress(address),
  profile: p ? { ...toPublic(p, houseBots), showOnLeaderboards: p.showOnLeaderboards } : null,
});

function createFaucet({ config, db, faucetWallet, now }: AppDeps, log: FaucetLogger): FaucetService | null {
  const env = config.faucet;
  if (env === null) return null;
  const wallet =
    faucetWallet ??
    createFaucetWallet({
      chain: chainFor(config.telcoin.network, env.rpcUrl),
      rpcUrl: env.rpcUrl,
      privateKey: env.key,
      receiptTimeoutMs: env.receiptTimeoutMs,
      pollMs: config.table?.pollMs ?? DEFAULT_RECEIPT_POLL_MS,
    });
  const { claimWei, dailyClaims, ipDailyClaims, receiptTimeoutMs } = env;
  const repo = faucetRepo(db);
  const table = config.table;
  const direct = table
    ? {
        vault: getAddress(table.playerVault.toLowerCase()),
        chainId: config.telcoin.network.chainId,
        toWalletWei: env.toWalletWei,
        forbiddenKeys: new Set(
          [privateKeyToAccount(table.relayerKey).address, wallet.address, table.handLedger, table.playerVault, table.complianceRegistry].map((a) => a.toLowerCase()),
        ),
      }
    : undefined;
  return new FaucetService({ repo, wallet, claimWei, dailyClaims, ipDailyClaims, receiptTimeoutMs, log, now: now ?? (() => new Date()), ...(direct ? { direct } : {}) });
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, db } = deps;
  const app = Fastify({ logger: deps.logger ?? false, trustProxy: config.trustedProxies, bodyLimit: BODY_LIMIT_BYTES });
  const players = playersRepo(db);
  const auth = authRepo(db);
  const houseBots = allHouseBots(config.table?.houseBots);
  const stats = statsRepo(db, houseBots, config.table?.tableNumbers);
  const hands = handsRepo(db, config.table?.tableNumbers);
  const faucet = createFaucet(deps, app.log);
  const siwe = createSiweService({
    auth,
    webOrigin: config.webOrigin,
    chainId: config.telcoin.network.chainId,
    contractWalletVerifier: deps.contractWalletVerifier,
  });
  const secureCookie = config.webOrigin.startsWith("https:");

  const cookieScope = {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookie,
    ...(config.cookieDomain === null ? {} : { domain: config.cookieDomain }),
  } as const;
  const clientKey = (req: FastifyRequest): string => limitKey(clientIp(req, config.ssrSharedSecret));

  registerEdgeHeaders(app, config.webOrigin);
  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    keyGenerator: clientKey,
    ...GLOBAL_LIMIT,
    errorResponseBuilder: (_req, ctx) =>
      Object.assign(new Error(`Too many requests. Try again in ${ctx.after}.`), { statusCode: 429 }),
  });

  await app.register(websocket, { options: { maxPayload: MAX_CLIENT_FRAME_BYTES } });

  // CSRF guard alongside SameSite=Lax: state-changing requests must come from the web origin.
  app.addHook("onRequest", async (req) => {
    if (SAFE_METHODS.has(req.method)) return;
    if (req.headers.origin !== config.webOrigin) throw new HttpError(403, "FORBIDDEN", "Origin not allowed.");
  });

  app.setNotFoundHandler((_req, reply) => reply.code(404).send(fail("NOT_FOUND", "Not found.")));
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const send = (status: number, code: ApiErrorCode, message: string) => reply.code(status).send(fail(code, message));
    if (err instanceof HttpError) return send(err.status, err.code, err.message);
    if (err instanceof AuthError) return send(401, err.code, err.message);
    if (err instanceof ChatError) return send(err.status, err.code, err.message);
    if (err instanceof FaucetError) return send(err.status, err.code, err.message);
    if (err instanceof ZodError) return send(400, "BAD_REQUEST", "Invalid request.");
    if (err instanceof UsernameInvalidError) return send(400, "USERNAME_INVALID", err.message);
    if (err instanceof CountryInvalidError) return send(400, "COUNTRY_INVALID", err.message);
    if (err instanceof UsernameTakenError) return send(409, "USERNAME_TAKEN", err.message);
    if (err instanceof ProfileExistsError) return send(409, "PROFILE_EXISTS", err.message);
    if (err.statusCode === 429) return send(429, "RATE_LIMITED", "Too many requests. Please slow down.");
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      return send(err.statusCode, "BAD_REQUEST", "Invalid request.");
    }
    req.log.error({ err, method: req.method, url: req.url }, "unhandled error");
    return send(500, "INTERNAL", "Something went wrong.");
  });

  const sessionToken = (req: FastifyRequest): string | undefined => req.cookies[SESSION_COOKIE] || undefined;
  const callerAddress = async (req: FastifyRequest): Promise<`0x${string}` | null> => {
    const token = sessionToken(req);
    const session = token ? await auth.findSession(token) : null;
    return session?.address ?? null;
  };
  const requireAddress = async (req: FastifyRequest): Promise<`0x${string}`> => {
    const address = await callerAddress(req);
    if (!address) throw new HttpError(401, "UNAUTHENTICATED", "Sign in first.");
    return address;
  };
  const setSessionCookie = (reply: FastifyReply, token: string): void => {
    reply.setCookie(SESSION_COOKIE, token, { ...cookieScope, maxAge: SESSION_TTL_SECONDS });
  };
  const clearSessionCookie = (reply: FastifyReply): void => {
    reply.clearCookie(SESSION_COOKIE, cookieScope);
  };

  app.post("/api/auth/challenge", { config: { rateLimit: AUTH_LIMIT } }, async (req) => {
    const { address } = parse(challengeBody, req.body);
    return ok({ message: await siwe.challenge(address) });
  });

  app.post("/api/auth/verify", { config: { rateLimit: AUTH_LIMIT } }, async (req, reply) => {
    const { message, signature } = parse(verifyBody, req.body);
    const { address, token } = await siwe.verify(message, signature, sessionToken(req));
    setSessionCookie(reply, token);
    return ok(toAccount(address, await players.findByAddress(address), houseBots));
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const token = sessionToken(req);
    if (token) await auth.deleteSession(token);
    clearSessionCookie(reply);
    return ok({});
  });

  app.get("/api/me", async (req) => {
    const address = await requireAddress(req);
    return ok(toAccount(address, await players.findByAddress(address), houseBots));
  });

  // The address comes from the session only, so nobody can ask for another player's hands.
  app.get("/api/me/hands", { config: { rateLimit: MY_HANDS_LIMIT } }, async (req) => {
    const address = await requireAddress(req);
    const { limit, before } = parse(myHandsQuery, req.query);
    const page = await hands.myHands(address, limit, before ?? null);
    const rows: MyHandView[] = page.hands;
    return ok(rows, { nextBefore: page.nextBefore });
  });

  app.post("/api/me/profile", async (req) => {
    const address = await requireAddress(req);
    const { username, country } = parse(createProfileBody, req.body);
    return ok(toAccount(address, await players.createProfile(address, username, country), houseBots));
  });

  app.patch("/api/me/profile", { config: { rateLimit: PROFILE_PATCH_LIMIT } }, async (req) => {
    const address = await requireAddress(req);
    const patch = parse(patchProfileBody, req.body);
    const updated = await players.updateProfile(address, patch);
    if (!updated) throw new HttpError(404, "NOT_FOUND", "Create a profile first.");
    // A seat shows only the country and the portrait of what a patch can change, so other patches leave the tables alone.
    if (patch.country !== undefined || patch.portrait !== undefined) {
      // The profile is saved by now, so a table that cannot re-read it must not fail the request.
      await Promise.all(
        [...(deps.tables?.loops.values() ?? [])].map((loop) =>
          loop.refreshIdentity(address).catch((err: unknown) => {
            req.log.error({ err, table: loop.table }, "refreshing a player's identity at a table failed");
          }),
        ),
      );
    }
    return ok(toAccount(address, updated, houseBots));
  });

  app.get("/api/usernames/:name", { config: { rateLimit: USERNAME_LIMIT } }, async (req) => {
    const { name } = parse(z.object({ name: z.string().max(MAX_FIELD_LENGTH) }), req.params);
    const checked = validateUsername(name);
    let result: UsernameAvailability;
    if (!checked.ok) result = { available: false, reason: checked.reason === "reserved" ? "reserved" : "invalid" };
    else result = (await players.findByUsername(checked.username)) ? { available: false, reason: "taken" } : { available: true };
    return ok(result);
  });

  app.get("/api/players/:username", async (req) => {
    const { username } = parse(z.object({ username: z.string().max(MAX_FIELD_LENGTH) }), req.params);
    const { period } = parse(periodQuery, req.query);
    const player = await players.findByUsername(username);
    // Excluded players (staff, self-excluded, compliance) get the same 404 as an unknown player. PLAN 3.11.
    if (!player || player.excludedReason !== null) throw new HttpError(404, "NOT_FOUND", "Player not found.");
    const view: PlayerProfileView = {
      player: toPublic(player, houseBots),
      stats: await stats.playerStats(player.address, period as "7d" | "30d" | "all"),
    };
    return ok(view, { sampleData: await stats.hasPlayerSampleData(player.address) });
  });

  app.get("/api/leaderboard", async (req) => {
    const q = parse(leaderboardQuery, req.query);
    const metric = q.metric as "net" | "bb100" | "hands";
    const period = q.period as "7d" | "30d" | "all";
    const caller = await callerAddress(req);
    const page = await stats.leaderboardPage(metric, period, q.limit, caller);
    const rows: LeaderboardEntry[] = page.rows;
    return ok(rows, {
      metric,
      period,
      limit: q.limit,
      total: page.total,
      ...(page.since ? { since: page.since } : {}),
      sampleData: await stats.hasSampleData(),
      // Only the caller ever receives their own entry.
      ...(caller ? { you: page.you } : {}),
    });
  });

  // The promise is kept, so that callers who arrive while it is being read share the one query.
  let recap: { at: number; view: Promise<RecapView> } | null = null;
  app.get("/api/recap", async () => {
    const at = (deps.now?.() ?? new Date()).getTime();
    if (recap === null || at - recap.at >= RECAP_KEPT_MS) {
      const read = { at, view: stats.recap() };
      recap = read;
      // A failed read is not kept.
      read.view.catch(() => {
        if (recap === read) recap = null;
      });
    }
    return ok(await recap.view);
  });

  const events = eventsRepo(db);
  let eventList: { at: number; view: Promise<EventView[]> } | null = null;
  app.get("/api/events", async () => {
    const at = (deps.now?.() ?? new Date()).getTime();
    if (eventList === null || at - eventList.at >= EVENTS_KEPT_MS) {
      const read = { at, view: events.list(at) };
      eventList = read;
      // A failed read is not kept.
      read.view.catch(() => {
        if (eventList === read) eventList = null;
      });
    }
    return ok(await eventList.view);
  });

  app.get("/api/faucet", async (req) => {
    const off: FaucetDirectView ={ enabled: false, amountWei: "0", available: false, claim: null };
    return ok(faucet ? await faucet.view(await callerAddress(req), clientKey(req)) : off);
  });

  // The TEL goes to the signed-in wallet, or to its own lobby balance, and nowhere else: a body only carries the session
  // key that wallet signed.
  app.post("/api/faucet/claim", async (req) => {
    if (!faucet) throw new HttpError(404, "FAUCET_OFF", "This server has no faucet.");
    const address = await requireAddress(req);
    const { authorization } = parse(claimBody, req.body);
    return ok(await faucet.claim(address, clientKey(req), authorization));
  });

  registerHealthRoutes(app, db, deps.health, faucet);
  const limits = { ...config.ws, clientKey };
  const loops = deps.tables?.loops;
  const chat = new ChatService({
    // The chat learns of a table only who has a seat, from the state every spectator gets.
    ...(loops
      ? {
          tables: {
            has: (table: number) => loops.has(table),
            mayWriteAt: async (address: string, table: number) => {
              const loop = loops.get(table);
              const player = loop === undefined ? null : await players.findByAddress(address);
              return loop !== undefined && player !== null && holdsSeat(loop.state(), player.username);
            },
          },
        }
      : {}),
    repo: chatRepo(db),
    players,
    moderators: config.chatModerators,
    houseBots,
    warn: (obj, msg) => app.log.warn(obj, msg),
  });
  registerChatRoutes(app, { chat, webOrigin: config.webOrigin, publicWsUrl: config.table?.publicWsUrl ?? null, limits, callerAddress, requireAddress });
  if (deps.tables) registerTableRoutes(app, deps.tables, limits);

  return app;
}
