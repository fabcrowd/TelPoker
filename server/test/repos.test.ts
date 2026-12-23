import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, migrate } from "../src/db";
import type { Db } from "../src/db/types";
import {
  CountryInvalidError,
  ProfileExistsError,
  UsernameInvalidError,
  UsernameTakenError,
} from "../src/repos/errors";
import { playersRepo } from "../src/repos/players";
import { addr, freshDb } from "./helpers";

describe("players repo (PGlite)", () => {
  let db: Db;
  let repo: ReturnType<typeof playersRepo>;
  beforeAll(async () => {
    db = await freshDb();
    repo = playersRepo(db);
  });
  afterAll(() => db.close());

  it("creates a profile and finds it by address and by username in any case", async () => {
    const row = await repo.createProfile(addr(1), "Alice_One", "GB");
    expect(row).toMatchObject({ address: addr(1), username: "Alice_One", country: "GB", showOnLeaderboards: true, excludedReason: null });
    expect((await repo.findByAddress(addr(1)))?.username).toBe("Alice_One");
    expect((await repo.findByUsername("ALICE_one"))?.address).toBe(addr(1));
    expect(await repo.findByUsername("nobody_here")).toBeNull();
  });

  it("refuses the same username in a different case", async () => {
    await repo.createProfile(addr(2), "CaseTest", "US");
    await expect(repo.createProfile(addr(3), "casetest", "US")).rejects.toBeInstanceOf(UsernameTakenError);
  });

  it("refuses a second profile for the same address", async () => {
    await repo.createProfile(addr(4), "FirstName", "US");
    await expect(repo.createProfile(addr(4), "SecondName", "US")).rejects.toBeInstanceOf(ProfileExistsError);
  });

  it("lets exactly one of two concurrent claims of a name win", async () => {
    const results = await Promise.allSettled([
      repo.createProfile(addr(5), "RaceName", "US"),
      repo.createProfile(addr(6), "racename", "US"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(UsernameTakenError);
  });

  it("refuses reserved and invalid usernames and unknown countries", async () => {
    await expect(repo.createProfile(addr(7), "telcoin_fan", "US")).rejects.toMatchObject({ reason: "reserved" });
    await expect(repo.createProfile(addr(7), "ab", "US")).rejects.toBeInstanceOf(UsernameInvalidError);
    await expect(repo.createProfile(addr(7), "Good_Name", "XX")).rejects.toBeInstanceOf(CountryInvalidError);
    expect(await repo.findByAddress(addr(7))).toBeNull();
  });

  it("updates country and leaderboard visibility but never the username", async () => {
    await repo.createProfile(addr(8), "Updatable", "US");
    const row = await repo.updateProfile(addr(8), { country: "DE", showOnLeaderboards: false });
    expect(row).toMatchObject({ username: "Updatable", country: "DE", showOnLeaderboards: false });
    await expect(repo.updateProfile(addr(8), { country: "XX" })).rejects.toBeInstanceOf(CountryInvalidError);
    expect(await repo.updateProfile(addr(99), { country: "DE" })).toBeNull();
  });

  it("stores a portrait, keeps it on a patch without one and clears it on null", async () => {
    expect((await repo.createProfile(addr(9), "Portraits", "US")).portrait).toBeNull();
    expect((await repo.updateProfile(addr(9), { portrait: "13.12.8.6.9.6" }))?.portrait).toBe("13.12.8.6.9.6");
    expect((await repo.updateProfile(addr(9), { showOnLeaderboards: false }))?.portrait).toBe("13.12.8.6.9.6");
    expect((await repo.findByAddress(addr(9)))?.portrait).toBe("13.12.8.6.9.6");
    expect((await repo.findByUsername("portraits"))?.portrait).toBe("13.12.8.6.9.6");
    expect((await repo.updateProfile(addr(9), { portrait: null }))?.portrait).toBeNull();
    // The column holds only the shape of a code.
    await expect(repo.updateProfile(addr(9), { portrait: "abc" })).rejects.toThrow();
  });
});

const PG_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!PG_URL)("players repo (Postgres, two connections)", () => {
  it("lets exactly one of two concurrent claims win", async () => {
    const dbA = createDb(PG_URL as string);
    const dbB = createDb(PG_URL as string);
    try {
      await migrate(dbA);
      const name = `Race${Date.now().toString(36)}`.slice(0, 16);
      const a = `0x${"a".repeat(30)}${Date.now().toString(16).slice(-10).padStart(10, "0")}` as const;
      const b = `0x${"b".repeat(30)}${Date.now().toString(16).slice(-10).padStart(10, "0")}` as const;
      const results = await Promise.allSettled([
        playersRepo(dbA).createProfile(a, name, "US"),
        playersRepo(dbB).createProfile(b, name.toLowerCase(), "US"),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(UsernameTakenError);
      await dbA.query("delete from players where address in ($1, $2)", [a, b]);
    } finally {
      await dbA.close();
      await dbB.close();
    }
  });
});
