// Who is signed in with a pass. The browser holds a random token; the database holds only its hash, so that reading the
// database signs nobody in.
import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../../db/types";

/** The dashboard owns this table and makes it itself, like admin_actions. */
const SCHEMA = `create table if not exists admin_sessions (
  token_hash text primary key,
  address text not null check (address ~ '^0x[0-9a-f]{40}$'),
  pass_id text not null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  checked_at timestamptz not null
)`;
const TOKEN_BYTES = 32;

export interface AdminSession {
  address: string;
  /** The number of the pass the wallet signed in with. */
  passId: bigint;
  expiresAt: number;
  /** When the chain last said that the wallet holds a pass. */
  checkedAt: number;
}

const hashOf = (token: string): string => createHash("sha256").update(token).digest("hex");

export class AdminSessions {
  readonly #db: Db;
  #table: Promise<void> | null = null;

  /** A connection that may write. */
  constructor(db: Db) {
    this.#db = db;
  }

  /** On first use, and again after a failure, as in actions.ts. */
  #ready(): Promise<void> {
    this.#table ??= this.#db.exec(SCHEMA).catch((error: unknown) => {
      this.#table = null;
      throw error;
    });
    return this.#table;
  }

  /** The new session's token, which is kept nowhere here. Also drops the sessions that have run out. */
  async create({ address, passId, checkedAt, now, lastsMs }: { address: string; passId: bigint; checkedAt: number; now: number; lastsMs: number }): Promise<string> {
    await this.#ready();
    await this.#db.query("delete from admin_sessions where expires_at <= $1", [new Date(now)]);
    const token = randomBytes(TOKEN_BYTES).toString("hex");
    await this.#db.query("insert into admin_sessions (token_hash, address, pass_id, created_at, expires_at, checked_at) values ($1, $2, $3, $4, $5, $6)", [hashOf(token), address, passId.toString(), new Date(now), new Date(now + lastsMs), new Date(checkedAt)]);
    return token;
  }

  async find(token: string): Promise<AdminSession | null> {
    await this.#ready();
    const [row] = await this.#db.query<{ address: string; pass_id: string; expires_at: Date; checked_at: Date }>("select address, pass_id, expires_at, checked_at from admin_sessions where token_hash = $1", [hashOf(token)]);
    return row === undefined ? null : { address: row.address, passId: BigInt(row.pass_id), expiresAt: row.expires_at.getTime(), checkedAt: row.checked_at.getTime() };
  }

  async markChecked(token: string, now: number): Promise<void> {
    await this.#db.query("update admin_sessions set checked_at = $2 where token_hash = $1", [hashOf(token), new Date(now)]);
  }

  async delete(token: string): Promise<void> {
    await this.#ready();
    await this.#db.query("delete from admin_sessions where token_hash = $1", [hashOf(token)]);
  }

  async deleteAll(address: string): Promise<void> {
    await this.#db.query("delete from admin_sessions where address = $1", [address]);
  }
}
