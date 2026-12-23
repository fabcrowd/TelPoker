// Settings of the admin dashboard process. Its secrets are the database address and the password; it takes no key.
import { z } from "zod";

export interface AdminEnv {
  /** Already set to read-only transactions. */
  databaseUrl: string;
  /** Where the game server answers /readyz and /api/tables. */
  serverUrl: string;
  host: string;
  port: number;
  password: string;
  /** Lower-case addresses of the house bots. A label only. */
  houseBots: ReadonlySet<string>;
}

const DEFAULT_PORT = 4300;
/** The page is on the internet and has no lockout, so the password itself must be beyond guessing. */
const MIN_PASSWORD = 20;

const schema = z.object({
  DATABASE_URL: z.string().regex(/^(postgres(ql)?:\/\/|pglite:.+)/),
  ADMIN_SERVER_URL: z.url({ protocol: /^https?$/ }).default("http://127.0.0.1:4000"),
  ADMIN_HOST: z.string().min(1).default("127.0.0.1"),
  ADMIN_PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_PORT),
  ADMIN_PASSWORD: z.string().min(MIN_PASSWORD),
  HOUSE_BOTS: z.string().default(""),
});

/** Names the bad key and never its value: some are secrets. */
export function loadAdminEnv(env: Record<string, string | undefined>): AdminEnv {
  const parsed = schema.safeParse(env);
  if (!parsed.success) throw new Error(`Invalid config key ${String(parsed.error.issues[0]?.path[0] ?? "env")}`);
  const v = parsed.data;
  return {
    databaseUrl: readOnlyUrl(v.DATABASE_URL),
    serverUrl: v.ADMIN_SERVER_URL.replace(/\/$/, ""),
    host: v.ADMIN_HOST,
    port: v.ADMIN_PORT,
    password: v.ADMIN_PASSWORD,
    houseBots: new Set((v.HOUSE_BOTS.match(/0x[0-9a-fA-F]{40}/g) ?? []).map((a) => a.toLowerCase())),
  };
}

/** Postgres then opens every transaction read-only and refuses a write by mistake. The role itself could still write. PGlite (tests) takes no options. */
function readOnlyUrl(databaseUrl: string): string {
  if (databaseUrl.startsWith("pglite:")) return databaseUrl;
  const url = new URL(databaseUrl);
  url.searchParams.set("options", "-c default_transaction_read_only=on");
  return url.toString();
}
