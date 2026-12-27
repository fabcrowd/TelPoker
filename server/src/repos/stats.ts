import {
  MIN_HANDS_FOR_WINRATE,
  TOURNAMENT_TABLES,
  type CountryCode,
  type LeaderboardMetric,
  type PlayerStats,
  type RecapView,
  type StatsPeriod,
} from "@telcoinpoker/shared";
import type { Db } from "../db/types";
import { shownTableNumber } from "./hands";
import { extractFacts } from "../stats/facts";
import { peopleNets } from "../stats/people";
import { emptySums, toPlayerStats } from "../stats/ratios";
import type { HandRecord, StatSums } from "../stats/types";
import { assertHandRecord } from "../stats/validate";

export type HandSource = "seed" | "chain";

/** What a player's hand history adds to a settled hand (repos/hands.ts). All of it is public on chain by then; never store it earlier. */
export interface HandReveal {
  /** The cards dealt to the board, empty when none was. */
  board?: readonly number[];
  settleTxHash?: string;
  /** Each seat's own two cards, by seat number. */
  holes?: ReadonlyMap<number, readonly [number, number]>;
}

// Fixed strings chosen from a validated enum, never user input.
const PERIOD_SQL: Record<StatsPeriod, string> = {
  "7d": "and f.ended_at >= now() - interval '7 days'",
  "30d": "and f.ended_at >= now() - interval '30 days'",
  all: "",
};

const FACT_COLUMNS = 21;

export interface LeaderboardRow {
  rank: number;
  username: string;
  country: CountryCode;
  portrait: string | null;
  hands: number;
  netWei: string;
  bb100: number | null;
  bot: boolean;
}

export interface LeaderboardPage {
  rows: LeaderboardRow[];
  total: number;
  you: LeaderboardRow | null;
  /** When the counting started (ISO 8601); left out when no row is ranked or it never restarted. */
  since?: string;
}

interface RawSums {
  hands: number;
  vpip: number;
  pfr: number;
  three_bet_opp: number;
  three_bet: number;
  cbet_opp: number;
  cbet: number;
  agg_postflop: number;
  calls_postflop: number;
  saw_flop: number;
  went_to_showdown: number;
  won_at_showdown: number;
  won_when_saw_flop: number;
  net_wei: string;
  net_centi_bb: string;
}

const SUMS_SQL = `
  count(*)::int as hands,
  (count(*) filter (where f.vpip))::int as vpip,
  (count(*) filter (where f.pfr))::int as pfr,
  (count(*) filter (where f.three_bet_opp))::int as three_bet_opp,
  (count(*) filter (where f.three_bet))::int as three_bet,
  (count(*) filter (where f.cbet_opp))::int as cbet_opp,
  (count(*) filter (where f.cbet))::int as cbet,
  coalesce(sum(f.agg_postflop), 0)::int as agg_postflop,
  coalesce(sum(f.calls_postflop), 0)::int as calls_postflop,
  (count(*) filter (where f.saw_flop))::int as saw_flop,
  (count(*) filter (where f.went_to_showdown))::int as went_to_showdown,
  (count(*) filter (where f.won_at_showdown))::int as won_at_showdown,
  (count(*) filter (where f.won_when_saw_flop))::int as won_when_saw_flop,
  coalesce(sum(f.net_wei), 0)::text as net_wei,
  coalesce(sum(f.net_centi_bb), 0)::text as net_centi_bb`;

const toSums = (r: RawSums): StatSums => ({
  hands: r.hands,
  vpip: r.vpip,
  pfr: r.pfr,
  threeBetOpp: r.three_bet_opp,
  threeBet: r.three_bet,
  cbetOpp: r.cbet_opp,
  cbet: r.cbet,
  aggPostflop: r.agg_postflop,
  callsPostflop: r.calls_postflop,
  sawFlop: r.saw_flop,
  wentToShowdown: r.went_to_showdown,
  wonAtShowdown: r.won_at_showdown,
  wonWhenSawFlop: r.won_when_saw_flop,
  netWei: BigInt(r.net_wei),
  netCentiBb: BigInt(r.net_centi_bb),
});

// The people_ columns hold what moved between people (stats/people.ts).
const ORDER_SQL: Record<LeaderboardMetric, string> = {
  net: "coalesce(sum(f.people_net_wei), 0) desc",
  bb100: "coalesce(sum(f.people_net_centi_bb), 0) / nullif(count(*) filter (where f.with_people), 0) desc",
  hands: "count(*) desc",
};

/** Matches the table id (`scope:number`) of a hand played at a tournament table (PLAN 3.18). */
const TOURNAMENT_HAND = `:(${TOURNAMENT_TABLES.join("|")})$`;
const isTournamentHand = (tableId: string): boolean => new RegExp(TOURNAMENT_HAND).test(tableId);

/** Every table's house bots together: a profile and a leaderboard row belong to no one table. */
export const allHouseBots = (byTable: ReadonlyMap<number, ReadonlySet<string>> | undefined): ReadonlySet<string> =>
  new Set([...(byTable?.values() ?? [])].flatMap((bots) => [...bots]));

/**
 * `houseBots` holds lower-case addresses. Their chips count nothing on the leaderboard and they are never listed, so
 * every repo that stores hands needs them: pass an empty set only when there are none. Leaderboard addresses never leave
 * this file.
 */
export function statsRepo(db: Db, houseBots: ReadonlySet<string>, tableNumbers: ReadonlyMap<number, number> = new Map()) {
  return {
    /** Validates, then stores the hand and its per-player facts in one transaction. Returns false when hand_id was already stored. */
    async ingestHand(hand: HandRecord & HandReveal, source: HandSource): Promise<boolean> {
      assertHandRecord(hand);
      const facts = extractFacts(hand);
      const holeCards = new Map(hand.seats.map((s) => [s.player.toLowerCase(), hand.holes?.get(s.seat)?.join(",") ?? null]));
      // A tournament's chips are no standing: its hands store no people figures, so no leaderboard counts them.
      const nets = isTournamentHand(hand.tableId) ? [] : peopleNets(hand, houseBots);
      const people = new Map(hand.seats.map((s, i) => [s.player.toLowerCase(), nets[i] ?? null]));
      // The uncalled bet is not in `committedWei` (table/handRecorder.ts), so this is the settled pot.
      const potWei = hand.results.reduce((sum, r) => sum + r.committedWei, 0n);
      return db.transaction(async (tx) => {
        const inserted = await tx.query(
          `insert into hands (hand_id, table_id, ended_at, big_blind_wei, source, board, settle_tx_hash, rake_wei, pot_wei)
           values ($1, $2, $3::timestamptz, $4::numeric, $5, $6, $7, $8::numeric, $9::numeric)
           on conflict (hand_id) do nothing returning hand_id`,
          [hand.handId, hand.tableId, hand.endedAt.toISOString(), hand.bigBlindWei.toString(), source,
            hand.board?.join(",") ?? null, hand.settleTxHash ?? null, hand.rakeWei.toString(), potWei.toString()],
        );
        if (inserted.length === 0) return false;
        const params: unknown[] = [];
        const tuples = facts.map((f, i) => {
          const o = i * FACT_COLUMNS;
          const mine = people.get(f.player.toLowerCase());
          params.push(
            f.handId, f.player.toLowerCase(), f.endedAt.toISOString(),
            f.vpip, f.pfr, f.threeBetOpp, f.threeBet, f.cbetOpp, f.cbet,
            f.aggPostflop, f.callsPostflop, f.sawFlop, f.wentToShowdown, f.wonAtShowdown, f.wonWhenSawFlop,
            f.netWei.toString(), f.netCentiBb.toString(), holeCards.get(f.player.toLowerCase()) ?? null,
            mine?.netWei.toString() ?? null, mine?.netCentiBb.toString() ?? null, mine?.withPeople ?? null,
          );
          const p = (n: number): string => `$${o + n}`;
          return `(${p(1)}, ${p(2)}, ${p(3)}::timestamptz, ${p(4)}, ${p(5)}, ${p(6)}, ${p(7)}, ${p(8)}, ${p(9)}, ${p(10)}, ${p(11)}, ${p(12)}, ${p(13)}, ${p(14)}, ${p(15)}, ${p(16)}::numeric, ${p(17)}::numeric, ${p(18)}, ${p(19)}::numeric, ${p(20)}::numeric, ${p(21)}::boolean)`;
        });
        await tx.query(
          `insert into player_hand_facts (hand_id, address, ended_at, vpip, pfr, three_bet_opp, three_bet, cbet_opp, cbet,
             agg_postflop, calls_postflop, saw_flop, went_to_showdown, won_at_showdown, won_when_saw_flop, net_wei, net_centi_bb, hole_cards,
             people_net_wei, people_net_centi_bb, with_people)
           values ${tuples.join(", ")}`,
          params,
        );
        return true;
      });
    },

    async playerSums(address: string, period: StatsPeriod): Promise<StatSums> {
      // BB/100 is over cash hands only; everything else counts every hand.
      const rows = await db.query<RawSums & { cash_hands: number; cash_centi_bb: string }>(
        `select ${SUMS_SQL},
           (count(*) filter (where h.table_id !~ $2))::int as cash_hands,
           coalesce(sum(f.net_centi_bb) filter (where h.table_id !~ $2), 0)::text as cash_centi_bb
         from player_hand_facts f join hands h on h.hand_id = f.hand_id
         where f.address = $1 ${PERIOD_SQL[period]}`,
        [address.toLowerCase(), TOURNAMENT_HAND],
      );
      const row = rows[0];
      if (!row) return emptySums();
      const sums = { ...toSums(row), netCentiBb: BigInt(row.cash_centi_bb) };
      return row.cash_hands === row.hands ? sums : { ...sums, bbHands: row.cash_hands };
    },

    async playerStats(address: string, period: StatsPeriod): Promise<PlayerStats> {
      return toPlayerStats(await this.playerSums(address, period));
    },

    /**
     * Only people with a profile, show_on_leaderboards and no excluded_reason, and only hands since the reset
     * (leaderboard_reset). Ties break by username_key.
     */
    async leaderboard(metric: LeaderboardMetric, period: StatsPeriod, limit: number): Promise<LeaderboardRow[]> {
      return (await this.leaderboardPage(metric, period, limit, null)).rows;
    },

    /** The first `limit` rows, how many players are ranked in all, and the caller's own row (null when the caller is not ranked). One query, so the three agree. */
    async leaderboardPage(metric: LeaderboardMetric, period: StatsPeriod, limit: number, caller: string | null): Promise<LeaderboardPage> {
      const having = metric === "bb100" ? "having count(*) filter (where f.with_people) >= $4" : "";
      const params: unknown[] = [limit, caller?.toLowerCase() ?? null, [...houseBots], ...(metric === "bb100" ? [MIN_HANDS_FOR_WINRATE] : [])];
      const rows = await db.query<{
        rank: number;
        total: number;
        is_caller: boolean;
        address: string;
        username: string;
        country: CountryCode;
        portrait: string | null;
        hands: number;
        people_hands: number;
        net_wei: string;
        net_centi_bb: string;
        since: Date | null;
      }>(
        `with ranked as (
           select p.address, p.username, p.country, p.portrait, count(*)::int as hands,
                  (count(*) filter (where f.with_people))::int as people_hands,
                  coalesce(sum(f.people_net_wei), 0)::text as net_wei, coalesce(sum(f.people_net_centi_bb), 0)::text as net_centi_bb,
                  (row_number() over (order by ${ORDER_SQL[metric]}, p.username_key))::int as rank,
                  (count(*) over ())::int as total,
                  coalesce(p.address = $2::text, false) as is_caller,
                  (select since from leaderboard_reset where isfinite(since)) as since
           from player_hand_facts f
           join players p on p.address = f.address
           where p.show_on_leaderboards and p.excluded_reason is null and f.address <> all($3::text[])
             -- Without people figures: a bot's row, also after it left HOUSE_BOTS, or one an older server stored.
             and f.with_people is not null
             and f.ended_at >= (select since from leaderboard_reset) ${PERIOD_SQL[period]}
           group by p.address, p.username, p.username_key, p.country, p.portrait
           ${having}
         )
         select * from ranked where rank <= $1::int or is_caller order by rank`,
        params,
      );
      const toRow = (r: (typeof rows)[number]): LeaderboardRow => {
        // Its BB/100 is over the hands with another person, and under the minimum there is none: `hands` counts all.
        const stats = toPlayerStats({
          ...emptySums(),
          hands: r.people_hands,
          netWei: BigInt(r.net_wei),
          netCentiBb: BigInt(r.net_centi_bb),
        });
        return {
          rank: r.rank,
          username: r.username,
          country: r.country,
          portrait: r.portrait,
          hands: r.hands,
          netWei: stats.netWei,
          bb100: r.people_hands < MIN_HANDS_FOR_WINRATE ? null : stats.bb100,
          bot: houseBots.has(r.address),
        };
      };
      const own = rows.find((r) => r.is_caller);
      const since = rows[0]?.since;
      return {
        rows: rows.filter((r) => r.rank <= limit).map(toRow),
        total: rows[0]?.total ?? 0,
        you: own ? toRow(own) : null,
        ...(since ? { since: new Date(since).toISOString() } : {}),
      };
    },

    /**
     * The last 24 hours of chain hands with at least one person dealt in; house bots are not counted. The hands are found by
     * the index on the facts' time, so an older history costs nothing. A hand with no stored pot can be no largest pot.
     */
    async recap(): Promise<RecapView> {
      const rows = await db.query<{ hands: number; players: number; table_id: string | null; pot_wei: string | null; big_blind_wei: string | null }>(
        // `offset 0` keeps each hand a lookup by its key: joined as one set, the planner may read all of `hands`.
        `with seats as (
           select f.hand_id, f.address from player_hand_facts f
           where f.ended_at >= now() - interval '24 hours' and f.address <> all($1::text[])
         ),
         recent as (
           select h.* from (select distinct hand_id from seats) s
           cross join lateral (select hand_id, table_id, ended_at, source, pot_wei, big_blind_wei from hands where hands.hand_id = s.hand_id offset 0) h
           where h.source = 'chain'
         ),
         largest as (
           select table_id, pot_wei::text as pot_wei, big_blind_wei::text as big_blind_wei from recent
           where pot_wei is not null
           order by recent.pot_wei / recent.big_blind_wei desc, ended_at desc, length(hand_id) desc, hand_id desc
           limit 1
         )
         select (select count(*)::int from recent) as hands,
                (select count(distinct address)::int from seats where hand_id in (select hand_id from recent)) as players,
                largest.table_id, largest.pot_wei, largest.big_blind_wei
         from (select 1) one left join largest on true`,
        [[...houseBots]],
      );
      const { hands, players, table_id, pot_wei, big_blind_wei } = rows[0]!;
      const table = table_id === null ? null : shownTableNumber(table_id, tableNumbers);
      const largestPot = table === null || pot_wei === null || big_blind_wei === null ? null : { tableNumber: table, potWei: pot_wei, bigBlindWei: big_blind_wei };
      return { hands, players, largestPot };
    },

    async hasSampleData(): Promise<boolean> {
      const rows = await db.query<{ found: boolean }>("select exists (select 1 from hands where source = 'seed') as found");
      return rows[0]?.found === true;
    },

    /** True when this player has at least one hand from the dev seed. */
    async hasPlayerSampleData(address: string): Promise<boolean> {
      const rows = await db.query<{ found: boolean }>(
        `select exists (select 1 from player_hand_facts f join hands h on h.hand_id = f.hand_id
           where f.address = $1 and h.source = 'seed') as found`,
        [address.toLowerCase()],
      );
      return rows[0]?.found === true;
    },
  };
}

export type StatsRepo = ReturnType<typeof statsRepo>;
