import { COUNTRY_CODES, validateUsername } from "@telcoinpoker/shared";
import type { Db } from "../../src/db/types";
import { playersRepo } from "../../src/repos/players";
import { statsRepo } from "../../src/repos/stats";
import { createRng, generateHand } from "../../src/stats/synthetic";

const SEED = 20261220;
const HAND_COUNT = 15_000;
const SPREAD_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEI_PER_TEL = 10n ** 18n;
const BIG_BLINDS_TEL = [10n, 50n, 100n, 500n];
const TABLE_COUNT = 6;
const TABLE_POOL_SIZE = 16;
const STAFF_INDEX = 3;
const HIDDEN_INDEX = 7;

const USERNAMES = [
  "river_rat", "ace_hunter", "bluffmaster", "tilt_proof", "pocket_rockets", "nutflush", "slowroller", "cbet_king",
  "the_grinder", "fold_equity", "chip_and_chair", "stack_attack", "dark_horse", "kicker_trouble", "late_position",
  "mad_donkey", "iron_stomach", "full_boat", "gutshot_gus", "whale_watcher", "quiet_shark", "button_basher",
  "bad_beat_bob", "sweet_set", "cold_caller", "short_stack_sam", "lucky_seven", "pot_odds_pete", "squeeze_play",
  "blind_thief", "check_raise_kid", "monster_draw", "orbit_queen", "sit_and_wait", "wheel_deal", "straight_flush",
  "turn_card_tom", "value_town", "wired_pair", "zen_nit",
];
const COUNTRIES = ["US", "GB", "DE", "FR", "BR", "JP", "CA", "AU", "SE", "ES", "NG", "IN"];

const addressOf = (i: number): `0x${string}` => `0x${(0x5eed0000 + i).toString(16).padStart(40, "0")}`;

export type SeedLog = (message: string) => void;

/** Fills an empty database with deterministic synthetic players and hands (source 'seed'). Never run in production. */
export async function runSeed(db: Db, log: SeedLog): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed when NODE_ENV=production.");
  const stats = statsRepo(db);
  if (await stats.hasSampleData()) {
    log("seed data already present, skipping");
    return;
  }
  const profiles = playersRepo(db);
  const rng = createRng(SEED);

  const addresses = USERNAMES.map((name, i) => {
    const check = validateUsername(name);
    if (!check.ok) throw new Error(`seed username ${name} is invalid: ${check.reason}`);
    return addressOf(i + 1);
  });
  for (const [i, name] of USERNAMES.entries()) {
    const country = COUNTRIES[i % COUNTRIES.length] ?? "US";
    if (!COUNTRY_CODES.includes(country as never)) throw new Error(`seed country ${country} is not valid`);
    await profiles.createProfile(addresses[i] as string, name, country);
  }
  await db.query("update players set excluded_reason = 'staff' where address = $1", [addresses[STAFF_INDEX]]);
  await profiles.updateProfile(addresses[HIDDEN_INDEX] as string, { showOnLeaderboards: false });

  const tables = Array.from({ length: TABLE_COUNT }, (_, t) => ({
    id: `seed-table-${t + 1}`,
    bigBlindWei: (BIG_BLINDS_TEL[t % BIG_BLINDS_TEL.length] as bigint) * WEI_PER_TEL,
    pool: [...addresses].sort(() => rng.next() - 0.5).slice(0, TABLE_POOL_SIZE),
  }));

  const now = Date.now();
  for (let n = 1; n <= HAND_COUNT; n++) {
    const table = tables[rng.int(0, tables.length - 1)] as (typeof tables)[number];
    const seated = [...table.pool].sort(() => rng.next() - 0.5).slice(0, rng.int(2, 6));
    const hand = generateHand(rng, {
      handId: `seed-${String(n).padStart(6, "0")}`,
      tableId: table.id,
      endedAt: new Date(now - Math.floor(rng.next() * SPREAD_DAYS * DAY_MS)),
      bigBlindWei: table.bigBlindWei,
      players: seated,
    });
    await stats.ingestHand(hand, "seed");
  }

  const [counts] = await db.query<{ players: number; hands: number; facts: number }>(
    `select (select count(*) from players)::int as players, (select count(*) from hands)::int as hands,
            (select count(*) from player_hand_facts)::int as facts`,
  );
  log(`seeded ${counts?.players} players, ${counts?.hands} hands, ${counts?.facts} player-hand facts`);
}
