import { MIN_HANDS_FOR_WINRATE } from "@telcoinpoker/shared";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../src/db/types";
import { buildApp } from "../src/http/app";
import { authRepo } from "../src/repos/auth";
import { playersRepo } from "../src/repos/players";
import { statsRepo } from "../src/repos/stats";
import type { HandRecord } from "../src/stats/types";
import { addr, freshDb, testConfig } from "./helpers";

const TEL = 10n ** 18n;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The loser posts the small blind and folds, so the winner is up by exactly `amount`. */
function blindWon(handId: string, winner: `0x${string}`, loser: `0x${string}`, amount: bigint, endedAt = new Date()): HandRecord {
  return {
    handId,
    tableId: "t",
    endedAt,
    bigBlindWei: 2n * amount,
    lastStreetDealt: "preflop",
    seats: [{ seat: 0, player: loser }, { seat: 1, player: winner }],
    actions: [
      { street: "preflop", seat: 0, type: "postSmallBlind", amountWei: amount },
      { street: "preflop", seat: 1, type: "postBigBlind", amountWei: 2n * amount },
      { street: "preflop", seat: 0, type: "fold", amountWei: 0n },
    ],
    showdownSeats: [],
    results: [
      { seat: 0, committedWei: amount, collectedWei: 0n },
      { seat: 1, committedWei: 2n * amount, collectedWei: 3n * amount },
    ],
    rakeWei: 0n,
  };
}

describe("GET /api/leaderboard: total and the caller's own rank", () => {
  const TOP = addr(1), TIE_Z = addr(2), TIE_A = addr(3), LOSER = addr(4), HIDDEN = addr(5), STAFF = addr(6), NO_PROFILE = addr(7), NO_HANDS = addr(8);
  let db: Db;
  let app: FastifyInstance;

  beforeAll(async () => {
    db = await freshDb();
    const players = playersRepo(db);
    const stats = statsRepo(db);
    await players.createProfile(TOP, "Topper", "US");
    await players.createProfile(TIE_Z, "Zed_Tie", "GB");
    await players.createProfile(TIE_A, "amy_tie", "NL");
    await players.createProfile(LOSER, "Lower", "JP");
    await players.createProfile(HIDDEN, "Hidden_H", "FR");
    await players.createProfile(STAFF, "Excluded_X", "DE");
    await players.createProfile(NO_HANDS, "Newcomer", "SE");
    await players.updateProfile(HIDDEN, { showOnLeaderboards: false });
    await db.query("update players set excluded_reason = 'staff' where address = $1", [STAFF]);
    await stats.ingestHand(blindWon("top", TOP, LOSER, 5n * TEL), "chain");
    await stats.ingestHand(blindWon("tie-z", TIE_Z, LOSER, TEL), "chain");
    await stats.ingestHand(blindWon("tie-a", TIE_A, LOSER, TEL), "chain");
    await stats.ingestHand(blindWon("hidden", HIDDEN, LOSER, 9n * TEL), "chain");
    await stats.ingestHand(blindWon("staff", STAFF, LOSER, 9n * TEL), "chain");
    await stats.ingestHand(blindWon("no-profile", NO_PROFILE, LOSER, 9n * TEL), "chain");
    app = await buildApp({ config: testConfig(), db });
  });
  afterAll(async () => {
    await app.close();
    await db.close();
  });

  async function board(query: string, caller?: `0x${string}`) {
    const headers = caller ? { cookie: `tp_session=${await authRepo(db).createSession(caller)}` } : {};
    const res = await app.inject({ method: "GET", url: `/api/leaderboard?${query}`, headers });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toMatch(/0x[0-9a-fA-F]{40}/);
    return { body: res.body, ...(res.json() as { data: { rank: number; username: string }[]; meta: { total: number; you?: object | null } }) };
  }

  it("orders by net, breaks a tie by username and counts only ranked players", async () => {
    const { data, meta, body } = await board("metric=net&period=all");
    expect(data.map((r) => [r.rank, r.username])).toEqual([[1, "Topper"], [2, "amy_tie"], [3, "Zed_Tie"], [4, "Lower"]]);
    expect(meta.total).toBe(4);
    expect(body).not.toMatch(/Hidden_H|Excluded_X/);
  });

  it("sends no own entry to a signed-out caller, also with a dead session cookie", async () => {
    expect((await board("metric=net")).meta).not.toHaveProperty("you");
    const res = await app.inject({ method: "GET", url: "/api/leaderboard", headers: { cookie: "tp_session=dead" } });
    expect(res.statusCode).toBe(200);
    expect(res.json().meta).not.toHaveProperty("you");
  });

  it("sends the caller's own entry when the limit cuts it off, and keeps the total", async () => {
    const { data, meta } = await board("metric=net&period=all&limit=2", LOSER);
    expect(data.map((r) => r.username)).toEqual(["Topper", "amy_tie"]);
    expect(meta.total).toBe(4);
    expect(meta.you).toEqual({ rank: 4, username: "Lower", country: "JP", hands: 6, netWei: (-34n * TEL).toString(), bb100: -50, bot: false, portrait: null });
  });

  it("carries each player's portrait in the list and in the caller's own entry", async () => {
    await playersRepo(db).updateProfile(TOP, { portrait: "3.0.5.2.9.1" });
    const { data, meta } = await board("metric=net&period=all", TOP);
    expect(data.map((r) => (r as { portrait?: string | null }).portrait)).toEqual(["3.0.5.2.9.1", null, null, null]);
    expect(meta.you).toMatchObject({ username: "Topper", portrait: "3.0.5.2.9.1" });
  });

  it("gives a listed caller the same entry as the list, and ranks per metric", async () => {
    const net = await board("metric=net&period=all", TIE_Z);
    expect(net.meta.you).toEqual(net.data[2]);
    expect((await board("metric=hands&period=all&limit=1", LOSER)).meta.you).toMatchObject({ rank: 1, hands: 6 });
  });

  it("sends null to a hidden, excluded, profile-less or handless caller, and never names them", async () => {
    for (const caller of [HIDDEN, STAFF, NO_PROFILE, NO_HANDS]) {
      const { meta, body } = await board("metric=net&period=all", caller);
      expect(meta.you).toBeNull();
      expect(meta.total).toBe(4);
      expect(body).not.toMatch(/Hidden_H|Excluded_X|Newcomer/);
    }
  });

  it("is empty with a total of 0 when nobody qualifies", async () => {
    const { data, meta } = await board("metric=bb100&period=all", TOP);
    expect(data).toEqual([]);
    expect(meta).toMatchObject({ total: 0, you: null });
  });

  it("applies the BB/100 minimum to the total and to the caller's own rank, inside the period", async () => {
    const other = await freshDb();
    try {
      const stats = statsRepo(other);
      const players = playersRepo(other);
      await players.createProfile(TOP, "Topper", "US");
      await players.createProfile(LOSER, "Lower", "JP");
      await players.createProfile(TIE_A, "Amy", "NL");
      for (let i = 0; i < MIN_HANDS_FOR_WINRATE; i++) {
        // One hand is outside the 7 days, so the week holds one hand too few.
        const endedAt = new Date(Date.now() - (i === 0 ? 10 * DAY_MS : 0));
        await stats.ingestHand(blindWon(`bb-${i}`, TOP, LOSER, TEL, endedAt), "chain");
      }
      await stats.ingestHand(blindWon("few", TIE_A, TOP, TEL), "chain");
      const all = await stats.leaderboardPage("bb100", "all", 1, LOSER);
      expect(all.rows.map((r) => r.username)).toEqual(["Topper"]);
      expect(all.total).toBe(2);
      expect(all.you).toMatchObject({ rank: 2, username: "Lower", bb100: -50 });
      expect((await stats.leaderboardPage("bb100", "all", 50, TIE_A)).you).toBeNull();
      // Topper reaches the minimum again through the extra hand; Lower is one short this week.
      expect(await stats.leaderboardPage("bb100", "7d", 50, LOSER)).toMatchObject({ total: 1, you: null });
    } finally {
      await other.close();
    }
  });
});
