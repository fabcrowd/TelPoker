import type { CountryCode } from "@telcoinpoker/shared";
import type { Db } from "../db/types";

export interface ChatRow {
  id: number;
  address: string;
  username: string;
  country: CountryCode;
  body: string;
  createdAt: Date;
  /** Null: the Global room. */
  table: number | null;
}

interface RawChat {
  table_id: number | null;
  id: number;
  address: string;
  username: string;
  country: CountryCode;
  body: string;
  created_at: Date;
}

const toRow = (r: RawChat): ChatRow => ({ id: r.id, address: r.address, username: r.username, country: r.country, body: r.body, createdAt: r.created_at, table: r.table_id });

export function chatRepo(db: Db) {
  return {
    /** The newest messages of one room (null: Global), oldest first. Removed messages and those of excluded players (PLAN 3.11) are left out. */
    async recent(limit: number, table: number | null = null): Promise<ChatRow[]> {
      // Two conditions and not "is not distinct from", which no index serves.
      const room = table === null ? "m.table_id is null" : "m.table_id = $2";
      const rows = await db.query<RawChat>(
        `select m.id, m.address, p.username, p.country, m.body, m.created_at, m.table_id
           from chat_messages m join players p on p.address = m.address
          where ${room} and m.removed_at is null and p.excluded_reason is null
          order by m.id desc limit $1`,
        table === null ? [limit] : [limit, table],
      );
      return rows.map(toRow).reverse();
    },

    async add(address: string, body: string, table: number | null = null): Promise<{ id: number; createdAt: Date }> {
      const rows = await db.query<{ id: number; created_at: Date }>(
        "insert into chat_messages (address, body, table_id) values ($1, $2, $3) returning id, created_at",
        [address.toLowerCase(), body, table],
      );
      const row = rows[0] as { id: number; created_at: Date };
      return { id: row.id, createdAt: row.created_at };
    },

    async mutedUntil(address: string): Promise<Date | null> {
      const rows = await db.query<{ muted_until: Date }>("select muted_until from chat_mutes where address = $1 and muted_until > now()", [
        address.toLowerCase(),
      ]);
      return rows[0]?.muted_until ?? null;
    },

    async authorOf(id: number): Promise<string | null> {
      const rows = await db.query<{ address: string }>("select address from chat_messages where id = $1", [id]);
      return rows[0]?.address ?? null;
    },

    /** Returns the ids taken down now; a message that is already down is not among them. */
    async removeOne(id: number, by: string): Promise<number[]> {
      const rows = await db.query<{ id: number }>(
        "update chat_messages set removed_at = now(), removed_by = $2 where id = $1 and removed_at is null returning id",
        [id, by.toLowerCase()],
      );
      return rows.map((r) => r.id);
    },

    /** Stops an author from writing for `hours` and takes down everything they wrote, in one transaction. */
    async muteAuthor(author: string, by: string, hours: number): Promise<number[]> {
      return db.transaction(async (tx) => {
        await tx.query(
          `insert into chat_mutes (address, muted_until, muted_by) values ($1, now() + make_interval(hours => $2::int), $3)
           on conflict (address) do update set muted_until = excluded.muted_until, muted_by = excluded.muted_by`,
          [author, hours, by.toLowerCase()],
        );
        const rows = await tx.query<{ id: number }>(
          "update chat_messages set removed_at = now(), removed_by = $2 where address = $1 and removed_at is null returning id",
          [author, by.toLowerCase()],
        );
        return rows.map((r) => r.id);
      });
    },

    async purge(days: number): Promise<void> {
      await db.query("delete from chat_messages where created_at < now() - make_interval(days => $1::int)", [days]);
    },
  };
}

export type ChatRepo = ReturnType<typeof chatRepo>;
