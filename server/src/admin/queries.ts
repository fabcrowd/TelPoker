// Every database read of the admin dashboard. Selects only. Session tokens and client addresses are never read.
import type { Db } from "../db/types";

export const PLAYERS_PER_PAGE = 50;
export const CLAIM_LIMIT = 25;
export const DAYS_SHOWN = 14;
/** A claim is normally confirmed within seconds. */
const STUCK_AFTER = "10 minutes";

export interface Totals {
  players: number;
  newPlayers7d: number;
  hands: number;
  hands24h: number;
  /** People, not house bots, dealt into a hand in the last 24 hours. */
  active24h: number;
  signedIn: number;
  claims: number;
  claimsStuck: number;
  claimsFailed: number;
}

export interface PlayerRow {
  address: string;
  username: string;
  country: string;
  created_at: Date;
  excluded_reason: string | null;
  show_on_leaderboards: boolean;
  hands: number;
  net_wei: string;
  last_hand_at: Date | null;
  claim: ClaimState | null;
}

export type ClaimState = "reserved" | "sent" | "confirmed" | "failed";

export interface ClaimRow {
  address: string;
  username: string | null;
  amount_wei: string;
  tx_hash: string | null;
  created_at: Date;
  state: ClaimState;
}

export interface DayRow {
  day: string;
  signups: number;
  hands: number;
  active: number;
  claims: number;
}

const CLAIM_STATE = `case when c.address is null then null when c.confirmed_at is not null then 'confirmed'
  when c.failed_at is not null then 'failed' when c.tx_hash is not null then 'sent' else 'reserved' end`;
/** Every claim: the current rows and the confirmed ones set aside for a top-up. */
const ALL_CLAIMS = `(select address, amount_wei, tx_hash, created_at, confirmed_at, failed_at from faucet_claims
  union all select address, amount_wei, tx_hash, created_at, confirmed_at, null from faucet_claims_settled)`;

const FOUND = "($1::text = '' or strpos(username_key, lower($1::text)) > 0 or starts_with(address, lower($1::text)))";

export function adminQueries(db: Db, houseBots: ReadonlySet<string>) {
  const bots = [...houseBots];
  return {
    async totals(): Promise<Totals> {
      const [row] = await db.query<Totals>(
        `select
           (select count(*) from players where address <> all($1::text[]))::int as "players",
           (select count(*) from players where address <> all($1::text[]) and created_at >= now() - interval '7 days')::int as "newPlayers7d",
           (select count(*) from hands where source = 'chain')::int as "hands",
           (select count(*) from hands where source = 'chain' and ended_at >= now() - interval '24 hours')::int as "hands24h",
           (select count(distinct f.address) from player_hand_facts f join hands h using (hand_id)
             where h.source = 'chain' and f.ended_at >= now() - interval '24 hours' and f.address <> all($1::text[]))::int as "active24h",
           (select count(distinct address) from sessions where expires_at > now() and address <> all($1::text[]))::int as "signedIn",
           (select count(*) from ${ALL_CLAIMS} c)::int as "claims",
           (select count(*) from faucet_claims where confirmed_at is null and failed_at is null
             and created_at < now() - interval '${STUCK_AFTER}')::int as "claimsStuck",
           (select count(*) from faucet_claims where failed_at is not null)::int as "claimsFailed"`,
        [bots],
      );
      if (row === undefined) throw new Error("the totals query gave no row");
      return row;
    },

    /** How many registered players the search finds: all of them for an empty one. */
    async playerCount(search: string): Promise<number> {
      const [row] = await db.query<{ n: number }>(`select count(*)::int as n from players where ${FOUND}`, [search]);
      return row?.n ?? 0;
    },

    /** One page, from 1, newest first. `search` matches part of a username or the start of an address. */
    players(search: string, page = 1): Promise<PlayerRow[]> {
      return db.query<PlayerRow>(
        `with shown as (
           select * from players
           where ${FOUND}
           order by created_at desc, username_key limit ${PLAYERS_PER_PAGE} offset $2::int
         ), played as (
           select f.address, count(*)::int as hands, sum(f.net_wei)::text as net_wei, max(f.ended_at) as last_hand_at
           from player_hand_facts f join shown s on s.address = f.address join hands h using (hand_id)
           where h.source = 'chain' group by f.address
         )
         select p.address, p.username, p.country, p.created_at, p.excluded_reason, p.show_on_leaderboards,
                coalesce(d.hands, 0) as hands, coalesce(d.net_wei, '0') as net_wei, d.last_hand_at,
                coalesce(${CLAIM_STATE}, (select 'confirmed' from faucet_claims_settled f where f.address = p.address limit 1)) as claim
         from shown p left join played d on d.address = p.address left join faucet_claims c on c.address = p.address
         order by p.created_at desc, p.username_key`,
        [search, (page - 1) * PLAYERS_PER_PAGE],
      );
    },

    claims(): Promise<ClaimRow[]> {
      return db.query<ClaimRow>(
        `select c.address, p.username, c.amount_wei::text as amount_wei, c.tx_hash, c.created_at, ${CLAIM_STATE} as state
         from ${ALL_CLAIMS} c left join players p on p.address = c.address
         order by c.created_at desc limit ${CLAIM_LIMIT}`,
      );
    },

    /** One row per UTC day, today first, days without anything included. */
    days(): Promise<DayRow[]> {
      const day = (column: string): string => `(${column} at time zone 'UTC')::date`;
      const since = `now() - interval '${DAYS_SHOWN} days'`;
      return db.query<DayRow>(
        `with d as (
           select (now() at time zone 'UTC')::date - n as day from generate_series(0, ${DAYS_SHOWN - 1}) n
         ), s as (
           select ${day("created_at")} as day, count(*)::int as n from players
           where created_at >= ${since} and address <> all($1::text[]) group by 1
         ), h as (
           select ${day("ended_at")} as day, count(*)::int as n from hands where source = 'chain' and ended_at >= ${since} group by 1
         ), a as (
           select ${day("f.ended_at")} as day, count(distinct f.address)::int as n from player_hand_facts f join hands h using (hand_id)
           where h.source = 'chain' and f.ended_at >= ${since} and f.address <> all($1::text[]) group by 1
         ), c as (
           select ${day("created_at")} as day, count(*)::int as n from ${ALL_CLAIMS} f where created_at >= ${since} group by 1
         )
         select to_char(d.day, 'YYYY-MM-DD') as day, coalesce(s.n, 0) as signups, coalesce(h.n, 0) as hands,
                coalesce(a.n, 0) as active, coalesce(c.n, 0) as claims
         from d left join s using (day) left join h using (day) left join a using (day) left join c using (day)
         order by d.day desc`,
        [bots],
      );
    },
  };
}

export type AdminQueries = ReturnType<typeof adminQueries>;
