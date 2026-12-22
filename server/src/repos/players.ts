import { isCountryCode, validateUsername, type CountryCode } from "@telcoinpoker/shared";
import type { Db } from "../db/types";
import { CountryInvalidError, ProfileExistsError, UsernameInvalidError, UsernameTakenError } from "./errors";

export type ExcludedReason = "staff" | "self_excluded" | "compliance";

export interface PlayerRow {
  address: `0x${string}`;
  username: string;
  /** Self-declared and display-only. Never read it for auth, geo-blocking, KYC or any eligibility check (PLAN 3.7). */
  country: CountryCode;
  showOnLeaderboards: boolean;
  excludedReason: ExcludedReason | null;
  createdAt: Date;
}

interface RawPlayer {
  address: `0x${string}`;
  username: string;
  country: CountryCode;
  show_on_leaderboards: boolean;
  excluded_reason: ExcludedReason | null;
  created_at: Date;
}

const COLUMNS = "address, username, country, show_on_leaderboards, excluded_reason, created_at";

const toRow = (r: RawPlayer): PlayerRow => ({
  address: r.address,
  username: r.username,
  country: r.country,
  showOnLeaderboards: r.show_on_leaderboards,
  excludedReason: r.excluded_reason,
  createdAt: r.created_at,
});

const UNIQUE_VIOLATION = "23505";
const USERNAME_CONSTRAINT = "players_username_key_unique";
const PRIMARY_KEY_CONSTRAINT = "players_pkey";

export function playersRepo(db: Db) {
  return {
    /** The unique constraints decide a race; there is no pre-check. Username is immutable after this call. */
    async createProfile(address: string, username: string, country: string): Promise<PlayerRow> {
      const checked = validateUsername(username);
      if (!checked.ok) throw new UsernameInvalidError(checked.reason);
      if (!isCountryCode(country)) throw new CountryInvalidError();
      try {
        const rows = await db.query<RawPlayer>(
          `insert into players (address, username, username_key, country) values ($1, $2, $3, $4) returning ${COLUMNS}`,
          [address.toLowerCase(), checked.username, checked.usernameKey, country],
        );
        return toRow(rows[0] as RawPlayer);
      } catch (err) {
        const e = err as { code?: string; constraint?: string };
        if (e.code === UNIQUE_VIOLATION && e.constraint === USERNAME_CONSTRAINT) throw new UsernameTakenError();
        if (e.code === UNIQUE_VIOLATION && e.constraint === PRIMARY_KEY_CONSTRAINT) throw new ProfileExistsError();
        throw err;
      }
    },

    async findByAddress(address: string): Promise<PlayerRow | null> {
      const rows = await db.query<RawPlayer>(`select ${COLUMNS} from players where address = $1`, [address.toLowerCase()]);
      return rows[0] ? toRow(rows[0]) : null;
    },

    async findByUsername(username: string): Promise<PlayerRow | null> {
      const rows = await db.query<RawPlayer>(`select ${COLUMNS} from players where username_key = $1`, [
        username.normalize("NFKC").trim().toLowerCase(),
      ]);
      return rows[0] ? toRow(rows[0]) : null;
    },

    /** There is no username update path: usernames are immutable. */
    async updateProfile(
      address: string,
      patch: { country?: string; showOnLeaderboards?: boolean },
    ): Promise<PlayerRow | null> {
      if (patch.country !== undefined && !isCountryCode(patch.country)) throw new CountryInvalidError();
      const rows = await db.query<RawPlayer>(
        `update players set country = coalesce($2, country), show_on_leaderboards = coalesce($3, show_on_leaderboards)
         where address = $1 returning ${COLUMNS}`,
        [address.toLowerCase(), patch.country ?? null, patch.showOnLeaderboards ?? null],
      );
      return rows[0] ? toRow(rows[0]) : null;
    },
  };
}

export type PlayersRepo = ReturnType<typeof playersRepo>;
