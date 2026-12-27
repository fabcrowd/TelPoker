import { expect, it } from "vitest";
import { statsRepo } from "../../src/repos/stats";
import { freshDb } from "../helpers";

it("finds out that there is no sample data from an index, not by reading every hand", async () => {
  const db = await freshDb();
  try {
    await db.exec(
      `insert into hands (hand_id, table_id, ended_at, big_blind_wei, source)
       select 'h' || i, 't', now(), 10, 'chain' from generate_series(1, 5000) i;
       analyze hands;`,
    );
    const plan = await db.query("explain select exists (select 1 from hands where source = 'seed') as found");
    expect(JSON.stringify(plan)).toContain("hands_seed_idx");
    expect(JSON.stringify(plan)).not.toContain("Seq Scan");
    expect(await statsRepo(db, new Set()).hasSampleData()).toBe(false);
  } finally {
    await db.close();
  }
});
