// The site's public API, read without signing in. Each answer is kept for 15 s: the server limits requests per address.
import { eventViewSchema, type EventView } from "@telcoinpoker/shared";
import { z } from "zod";
import type { Clock } from "./clock";

const CACHE_MS = 15_000;
const TIMEOUT_MS = 4_000;
const MAX_ENTRIES = 200;

const wei = z
  .string()
  .regex(/^-?\d+$/)
  .transform((value) => BigInt(value));
const tableSchema = z.object({
  id: z.number().int().positive(),
  // The number people know a replacement table by; absent: the id.
  number: z.number().int().positive().optional(),
  name: z.string(),
  smallBlind: wei,
  bigBlind: wei,
  minBuyIn: wei,
  maxBuyIn: wei,
  maxSeats: z.number().int(),
  // `staff`: a seat of the operator's own test accounts, which is announced no more than a bot's.
  seats: z.array(z.object({ bot: z.boolean(), seat: z.number().int().optional(), staff: z.boolean().optional() })),
  status: z.string(),
  // Absent from an older server.
  held: z.array(z.object({ seat: z.number().int() })).optional(),
  claims: z.array(z.number().int()).optional(),
  pots: z.array(z.object({ hand: z.string(), pot: wei, players: z.number().int() })).optional(),
  event: eventViewSchema.nullable().optional(),
  stats: z.object({ handsPerHour: z.number().int().nullable() }).optional(),
});
// The claim's `available` and `networkLimited` speak of the caller's address, here the bot's server, so they are not read.
const faucetSchema = z.object({ enabled: z.boolean(), amountWei: wei });
const leaderSchema = z.object({ rank: z.number().int(), username: z.string(), hands: z.number(), netWei: wei, bot: z.boolean() });
const recapSchema = z.object({
  hands: z.number().int(),
  players: z.number().int(),
  largestPot: z.object({ tableNumber: z.number().int(), potWei: wei, bigBlindWei: wei }).nullable(),
});
const playerSchema = z.object({
  player: z.object({ username: z.string(), bot: z.boolean() }),
  stats: z.object({ hands: z.number(), netWei: wei, bb100: z.number().nullable(), vpip: z.number().nullable(), pfr: z.number().nullable() }),
});
const readySchema = z.object({ ok: z.boolean(), tables: z.array(z.object({ state: z.string() })) });

export type ApiTable = z.infer<typeof tableSchema>;
export type ApiFaucet = z.infer<typeof faucetSchema>;
export type ApiLeader = z.infer<typeof leaderSchema>;
export type ApiRecap = z.infer<typeof recapSchema>;
export type ApiPlayer = z.infer<typeof playerSchema>;
export type ApiReady = z.infer<typeof readySchema>;

export interface SiteApi {
  tables(): Promise<ApiTable[]>;
  faucet(): Promise<ApiFaucet>;
  leaderboard(): Promise<ApiLeader[]>;
  /** As many rows of the same 7 days as the route gives, so that enough people are left when the bots are taken out. */
  weekLeaders(): Promise<ApiLeader[]>;
  /** The last 24 hours in numbers. */
  recap(): Promise<ApiRecap>;
  /** Null when there is no public player of that name. */
  player(username: string): Promise<ApiPlayer | null>;
  ready(): Promise<ApiReady>;
  /** The scheduled tables and tournaments. */
  events(): Promise<EventView[]>;
}

export function createSiteApi(origin: string, fetcher: typeof fetch, clock: Clock): SiteApi {
  const cache = new Map<string, { at: number; answer: Promise<{ status: number; body: unknown }> }>();

  const read = (path: string): Promise<{ status: number; body: unknown }> => {
    const now = clock.now();
    const kept = cache.get(path);
    if (kept !== undefined && now - kept.at < CACHE_MS) return kept.answer;
    for (const [key, entry] of cache) if (now - entry.at >= CACHE_MS || cache.size >= MAX_ENTRIES) cache.delete(key);
    const abort = new AbortController();
    const cancel = clock.setTimeout(() => abort.abort(), TIMEOUT_MS);
    const answer = fetcher(`${origin}${path}`, { signal: abort.signal })
      .then(async (res) => ({ status: res.status, body: (await res.json()) as unknown }))
      .finally(cancel);
    cache.set(path, { at: now, answer });
    return answer;
  };

  const data = async <T>(path: string, schema: z.ZodType<T>): Promise<T> => {
    const { status, body } = await read(path);
    if (status !== 200) throw new Error("the API answered an error");
    return z.object({ success: z.literal(true), data: z.unknown() }).transform((envelope) => schema.parse(envelope.data)).parse(body);
  };

  return {
    tables: () => data("/api/tables", z.array(tableSchema)),
    faucet: () => data("/api/faucet", faucetSchema),
    leaderboard: () => data("/api/leaderboard?metric=net&period=7d&limit=5", z.array(leaderSchema)),
    weekLeaders: () => data("/api/leaderboard?metric=net&period=7d&limit=100", z.array(leaderSchema)),
    recap: () => data("/api/recap", recapSchema),
    events: () => data("/api/events", z.array(eventViewSchema)),
    player: async (username) => {
      const path = `/api/players/${encodeURIComponent(username)}?period=all`;
      return (await read(path)).status === 404 ? null : data(path, playerSchema);
    },
    // Not in an envelope, and 503 with the same body when the server is not ready.
    ready: async () => {
      const { status, body } = await read("/readyz");
      if (status !== 200 && status !== 503) throw new Error("the API answered an error");
      return readySchema.parse(body);
    },
  };
}
