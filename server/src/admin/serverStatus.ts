// What the game server says about itself, from the same public routes that every visitor can call.
import { z } from "zod";

const LIMIT_MS = 3_000;
const wei = z.string().regex(/^-?\d+$/);

const readySchema = z.object({
  database: z.boolean(),
  tables: z.array(z.object({ table: z.number(), state: z.string() })),
  relayerAddress: z.string().nullable(),
  relayerBalanceWei: wei.nullable(),
  relayerLow: z.boolean(),
  faucetAddress: z.string().nullable().optional(),
  faucetBalanceWei: wei.nullable().optional(),
});
const tablesSchema = z.object({
  data: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      smallBlind: wei,
      bigBlind: wei,
      maxSeats: z.number(),
      status: z.string(),
      handInPlay: z.boolean(),
      pot: wei.nullable(),
      seats: z.array(z.object({ seat: z.number(), username: z.string(), stack: wei, bot: z.boolean() })),
      stats: z.object({ handsSettled: z.number(), handsPerHour: z.number().nullable() }),
    }),
  ),
});

export type Ready = z.output<typeof readySchema>;
export type LiveTable = z.output<typeof tablesSchema>["data"][number];
export interface ServerStatus {
  /** Null when the server gave no usable answer. */
  ready: Ready | null;
  tables: LiveTable[] | null;
}

export async function readServerStatus(serverUrl: string, fetcher: typeof fetch = fetch): Promise<ServerStatus> {
  // The status code is ignored: /readyz answers 503 with the same body when something is wrong.
  const read = async <S extends z.ZodType>(path: string, schema: S): Promise<z.output<S> | null> => {
    try {
      const res = await fetcher(`${serverUrl}${path}`, { signal: AbortSignal.timeout(LIMIT_MS) });
      return schema.parse(await res.json());
    } catch {
      return null; // shown on the page as "no answer"
    }
  };
  const [ready, tables] = await Promise.all([read("/readyz", readySchema), read("/api/tables", tablesSchema)]);
  return { ready, tables: tables?.data ?? null };
}
