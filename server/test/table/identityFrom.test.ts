// The resolver the table service wires in: what a seat shows comes from the player's stored profile (PLAN 3.11).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, migrate } from "../../src/db";
import type { Db } from "../../src/db/types";
import { playersRepo } from "../../src/repos/players";
import { identityFrom } from "../../src/table/service";
import { addr } from "../helpers";

describe("the identity a table seat shows", () => {
  let db: Db;
  beforeAll(async () => {
    db = createDb("pglite:memory");
    await migrate(db);
  });
  afterAll(() => db.close());

  it("carries the stored username, country and portrait", async () => {
    const players = playersRepo(db);
    await players.createProfile(addr(1), "Seated", "NL");
    await players.updateProfile(addr(1), { portrait: "3.0.5.2.9.1" });
    expect(await identityFrom(players)(addr(1))).toEqual({ username: "Seated", country: "NL", portrait: "3.0.5.2.9.1" });
  });

  it("is null for an address with no profile", async () => {
    expect(await identityFrom(playersRepo(db))(addr(2))).toBeNull();
  });
});
