import { COUNTRY_CODES, validateUsername } from "@telcoinpoker/shared";
import type { Db } from "../../src/db/types";
import { playersRepo } from "../../src/repos/players";
import { statsRepo } from "../../src/repos/stats";
import { createRng, generateHand } from "../../src/stats/synthetic";
import { E2E_HAND_COUNT, e2eSettleHash } from "./e2ePlayer";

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

const E2E_OPPONENT = addressOf(USERNAMES.length + 1);
const E2E_USERNAME = "e2e_known";
const E2E_BB_WEI = 2n * WEI_PER_TEL;
const E2E_FIRST_HAND_AT = Date.UTC(2026, 11, 1, 12, 0, 0);
const E2E_TABLES = 3;
/** The one hand that ends with no win and no loss. */
const E2E_SPLIT_HAND = 23;
/** Hand 6 ends when hand 5 does: the pair straddles the first page of 20. */
const E2E_TIED_HAND = 6;

/**
 * Hands of one known address for the browser tests (source 'seed'), all the same on every run. Hand n is newer than
 * hand n-1; even hands keep cards, a board and a settle hash, odd ones none. Never run in production.
 * The player gets a profile that stays off the leaderboards, so these hands change no page that other tests measure.
 */
export async function seedE2eHands(db: Db, address: string): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed when NODE_ENV=production.");
  // The seed has no house bots.
  const stats = statsRepo(db, new Set());
  const player = address.toLowerCase() as `0x${string}`;
  const players = playersRepo(db);
  if (!(await players.findByAddress(player))) {
    await players.createProfile(player, E2E_USERNAME, "NL");
    await players.updateProfile(player, { showOnLeaderboards: false });
  }
  const small = E2E_BB_WEI / 2n;
  for (let n = 1; n <= E2E_HAND_COUNT; n++) {
    const recorded = n % 2 === 0;
    // The player's share of the two big blinds in the pot: all, half or nothing.
    const collected = n === E2E_SPLIT_HAND ? E2E_BB_WEI : n % 4 < 2 ? 2n * E2E_BB_WEI : 0n;
    const street = recorded ? "river" : "preflop";
    const low = n % 13;
    await stats.ingestHand(
      {
        handId: `seed:mine:${n}`,
        tableId: `seed:table:${(n % E2E_TABLES) + 1}`,
        endedAt: new Date(E2E_FIRST_HAND_AT + (n === E2E_TIED_HAND ? n - 1 : n) * 60 * 60 * 1000),
        bigBlindWei: E2E_BB_WEI,
        lastStreetDealt: street,
        seats: [{ seat: 0, player }, { seat: 1, player: E2E_OPPONENT }],
        actions: [
          { street: "preflop", seat: 0, type: "postSmallBlind", amountWei: small },
          { street: "preflop", seat: 1, type: "postBigBlind", amountWei: E2E_BB_WEI },
          { street: "preflop", seat: 0, type: "call", amountWei: E2E_BB_WEI - small },
          { street: "preflop", seat: 1, type: "check", amountWei: 0n },
        ],
        showdownSeats: recorded ? [0, 1] : [],
        results: [
          { seat: 0, committedWei: E2E_BB_WEI, collectedWei: collected },
          { seat: 1, committedWei: E2E_BB_WEI, collectedWei: 2n * E2E_BB_WEI - collected },
        ],
        rakeWei: 0n,
        ...(recorded
          ? {
              board: [26, 27, 28, 29, 30],
              settleTxHash: e2eSettleHash(n),
              holes: new Map<number, [number, number]>([[0, [low, 13 + low]], [1, [39 + low, 31 + (n % 8)]]]),
            }
          : {}),
      },
      "seed",
    );
  }
}

/** Fills an empty database with deterministic synthetic players and hands (source 'seed'). Never run in production. */
export async function runSeed(db: Db, log: SeedLog): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed when NODE_ENV=production.");
  // The seed has no house bots.
  const stats = statsRepo(db, new Set());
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
  // The migration starts the leaderboard at its own run, after these hands: the reset is moved before them.
  await db.query("update leaderboard_reset set since = $1::timestamptz", [new Date(now - (SPREAD_DAYS + 1) * DAY_MS).toISOString()]);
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
