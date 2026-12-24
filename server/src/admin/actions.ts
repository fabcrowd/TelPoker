// The log of what the operator did, and the one way to do it: once. An action's id comes with its form, so sending the form
// again finds the row and does nothing. The row and the work are written in one transaction: what is in the log happened,
// and what failed is not in it.
import type { Db } from "../db/types";

/** The dashboard owns this table and makes it itself, like admin_gifts. */
const SCHEMA = `create table if not exists admin_actions (
  id uuid primary key,
  at timestamptz not null default now(),
  operator text not null,
  kind text not null,
  target text null check (target is null or target ~ '^0x[0-9a-f]{40}$'),
  detail text not null default ''
)`;

export interface AdminAction {
  /** From the form. */
  id: string;
  operator: string;
  kind: string;
  /** A lower-case wallet address, or null. */
  target: string | null;
  /** A short line for people. Never a secret. */
  detail: string;
}

export interface ActionRow extends AdminAction {
  at: Date;
}

export class AdminActions {
  readonly #db: Db;
  #table: Promise<void> | null = null;

  /** A connection that may write. */
  constructor(db: Db) {
    this.#db = db;
  }

  /** On first use, and again after a failure, so that the dashboard starts and shows a database outage. */
  #ready(): Promise<void> {
    this.#table ??= this.#db.exec(SCHEMA).catch((error: unknown) => {
      this.#table = null;
      throw error;
    });
    return this.#table;
  }

  /** "repeat" when this id is in the log already. `work` must write through `tx` only, or it is not part of the action. */
  async run({ id, operator, kind, target, detail }: AdminAction, work: (tx: Db) => Promise<void>): Promise<"done" | "repeat"> {
    await this.#ready();
    return this.#db.transaction(async (tx) => {
      // The same id at the same moment waits here until the first one has ended.
      const logged = await tx.query("insert into admin_actions (id, operator, kind, target, detail) values ($1, $2, $3, $4, $5) on conflict (id) do nothing returning id", [id, operator, kind, target, detail]);
      if (logged.length === 0) return "repeat";
      await work(tx);
      return "done";
    });
  }

  /** Newest first, of one wallet or of all. */
  async list(target: string | null, limit: number): Promise<ActionRow[]> {
    await this.#ready();
    return this.#db.query<ActionRow>("select id, at, operator, kind, target, detail from admin_actions where $1::text is null or target = $1 order by at desc, id limit $2::int", [target, limit]);
  }
}
