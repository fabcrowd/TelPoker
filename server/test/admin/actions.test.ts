import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AdminActions, type AdminAction } from "../../src/admin/actions";
import type { Db } from "../../src/db/types";
import { addr, freshDb } from "../helpers";

let db: Db;
let actions: AdminActions;

beforeEach(async () => {
  db = await freshDb();
  await db.exec("create table effects (n integer not null)");
  actions = new AdminActions(db);
});
afterEach(() => db.close());

const action = (change: Partial<AdminAction> = {}): AdminAction => ({ id: randomUUID(), operator: "admin", kind: "note", target: addr(1), detail: "a note", ...change });
const effect = async (tx: Db): Promise<void> => void (await tx.query("insert into effects values (1)"));
const effects = async (): Promise<number> => (await db.query("select n from effects")).length;

describe("actions", () => {
  it("runs the work and logs it", async () => {
    const one = action();
    expect(await actions.run(one, effect)).toBe("done");
    expect(await effects()).toBe(1);
    expect(await actions.list(null, 10)).toEqual([{ ...one, at: expect.any(Date) }]);
  });

  it("does nothing the second time, also when both arrive at once", async () => {
    const same = action();
    const answers = await Promise.all([actions.run(same, effect), actions.run(same, effect)]);
    expect(answers.sort()).toEqual(["done", "repeat"]);
    expect(await actions.run(same, effect)).toBe("repeat");
    expect([await effects(), (await actions.list(null, 10)).length]).toEqual([1, 1]);
  });

  it("logs nothing and keeps nothing of work that fails, and the same id can be tried again", async () => {
    const one = action();
    await expect(
      actions.run(one, async (tx) => {
        await effect(tx);
        throw new Error("no luck");
      }),
    ).rejects.toThrow("no luck");
    expect([await effects(), await actions.list(null, 10)]).toEqual([0, []]);
    expect(await actions.run(one, effect)).toBe("done");
  });

  it("lists newest first, of one wallet or of all, up to the limit", async () => {
    const dated = (at: string, change: Partial<AdminAction>): Promise<unknown> => {
      const one = action(change);
      return actions.run(one, async (tx) => void (await tx.query("update admin_actions set at = $2::timestamptz where id = $1", [one.id, at])));
    };
    await dated("2026-12-02T00:00:00Z", { detail: "second", target: addr(2) });
    await dated("2026-12-01T00:00:00Z", { detail: "first" });
    await dated("2026-12-03T00:00:00Z", { detail: "third", target: null });
    const details = async (target: string | null, limit: number): Promise<string[]> => (await actions.list(target, limit)).map((r) => r.detail);
    expect(await details(null, 10)).toEqual(["third", "second", "first"]);
    expect(await details(null, 2)).toEqual(["third", "second"]);
    expect(await details(addr(1), 10)).toEqual(["first"]);
  });

  it("has an empty list before the first action", async () => {
    expect(await actions.list(null, 10)).toEqual([]);
  });
});
