// A database can have a later-numbered migration before an earlier one arrives from a merged branch.
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createDb, migrate } from "../../src/db";
import type { Db } from "../../src/db/types";

const MIGRATIONS = fileURLToPath(new URL("../../migrations", import.meta.url));
const LATE = "005_player_portrait.sql";

describe("migrations applied out of order", () => {
  let db: Db | null = null;
  let dir: string | null = null;
  afterEach(async () => {
    await db?.close();
    if (dir !== null) await rm(dir, { recursive: true, force: true });
    db = null;
    dir = null;
  });

  it("applies the portrait migration once to a database that already has 006", async () => {
    dir = await mkdtemp(join(tmpdir(), "tp-migrations-"));
    for (const name of await readdir(MIGRATIONS)) {
      if (name !== LATE) await copyFile(join(MIGRATIONS, name), join(dir, name));
    }
    db = createDb("pglite:memory");
    expect(await migrate(db, dir)).toContain("006_faucet_settled.sql");
    const portraitColumns = () =>
      db!.query("select column_name from information_schema.columns where table_name = 'players' and column_name = 'portrait'");
    expect(await portraitColumns()).toHaveLength(0);

    expect(await migrate(db)).toEqual([LATE]);
    expect(await portraitColumns()).toHaveLength(1);
    expect(await migrate(db)).toEqual([]);
  });
});
