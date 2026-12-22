import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../db/types";

export const SESSION_TTL_SECONDS = 12 * 60 * 60;
const SESSION_TOKEN_BYTES = 32;
const EXPIRED_PURGE_BATCH = 500;

const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

export function authRepo(db: Db) {
  return {
    async createNonce(nonce: string, address: string, message: string, expiresAt: Date): Promise<void> {
      await db.query("delete from siwe_nonces where expires_at <= now()");
      await db.query("insert into siwe_nonces (nonce, address, message, expires_at) values ($1, $2, $3, $4::timestamptz)", [
        nonce,
        address.toLowerCase(),
        message,
        expiresAt.toISOString(),
      ]);
    },

    /** One atomic statement: a nonce can be consumed once, and never after it expires. */
    async consumeNonce(nonce: string): Promise<{ address: `0x${string}`; message: string } | null> {
      const rows = await db.query<{ address: `0x${string}`; message: string }>(
        "delete from siwe_nonces where nonce = $1 and expires_at > now() returning address, message",
        [nonce],
      );
      return rows[0] ?? null;
    },

    /** Returns the raw token for the cookie. Only its sha256 is stored. */
    async createSession(address: string): Promise<string> {
      const token = randomBytes(SESSION_TOKEN_BYTES).toString("base64url");
      // Locked rows are skipped, so two logins never wait on or deadlock over the same expired rows.
      await db.query(
        `delete from sessions where token_hash in (
           select token_hash from sessions where expires_at <= now()
           order by expires_at limit ${EXPIRED_PURGE_BATCH} for update skip locked
         )`,
      );
      await db.query(
        "insert into sessions (token_hash, address, expires_at) values ($1, $2, now() + make_interval(secs => $3::int))",
        [hashToken(token), address.toLowerCase(), SESSION_TTL_SECONDS],
      );
      return token;
    },

    async findSession(token: string): Promise<{ address: `0x${string}` } | null> {
      const rows = await db.query<{ address: `0x${string}` }>(
        "select address from sessions where token_hash = $1 and expires_at > now()",
        [hashToken(token)],
      );
      return rows[0] ?? null;
    },

    async deleteSession(token: string): Promise<void> {
      await db.query("delete from sessions where token_hash = $1", [hashToken(token)]);
    },
  };
}

export type AuthRepo = ReturnType<typeof authRepo>;
