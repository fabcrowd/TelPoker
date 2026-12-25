// The hand history columns arrive on a database that already holds hands.
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { createDb, migrate } from "../../src/db";

const MIGRATIONS = fileURLToPath(new URL("../../migrations", import.meta.url));
const HISTORY = "007_hand_history.sql";

it("adds the hand history columns to a database with rows, which stay null", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tp-migrations-"));
  const db = createDb("pglite:memory");
  try {
    for (const name of await readdir(MIGRATIONS)) {
      if (name !== HISTORY) await copyFile(join(MIGRATIONS, name), join(dir, name));
    }
    await migrate(db, dir);
    await db.exec(
      `insert into hands (hand_id, table_id, ended_at, big_blind_wei, source) values ('h', 't', now(), 10, 'chain');
       insert into player_hand_facts (hand_id, address, ended_at, vpip, pfr, three_bet_opp, three_bet, cbet_opp, cbet,
         agg_postflop, calls_postflop, saw_flop, went_to_showdown, won_at_showdown, won_when_saw_flop, net_wei, net_centi_bb)
       values ('h', 'a', now(), false, false, false, false, false, false, 0, 0, false, false, false, false, 1, 10);`,
    );

    expect(await migrate(db)).toEqual([HISTORY]);
    expect(await db.query("select board, settle_tx_hash, rake_wei from hands")).toEqual([{ board: null, settle_tx_hash: null, rake_wei: null }]);
    expect(await db.query("select hole_cards from player_hand_facts")).toEqual([{ hole_cards: null }]);
    expect(await migrate(db)).toEqual([]);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
