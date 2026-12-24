// The chain reader's tables: a range is written once however often it is read, and wholly or not at all.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureSchema, pendingTxs, readCursor, setBlockTime, setReceipt, writeRange, type Cursor, type StoredLog } from "../../src/admin/chain/store";
import type { Db } from "../../src/db/types";
import { addr, freshDb } from "../helpers";

const VAULT = addr(5);
const cursor = (nextBlock: bigint): Cursor => ({ vault: VAULT, ledger: addr(6), registry: addr(7), firstBlock: 10n, nextBlock, headBlock: 100n, readAt: new Date("2026-12-24T10:00:00Z") });
const log = (over: Partial<StoredLog>): StoredLog => ({
  contract: "ledger", event: "Acted", tableId: null, handId: 1n, player: null, seat: 0, amount: 5n, blockNumber: 10n, logIndex: 0, txHash: "0xa", ...over,
});
const LOGS: StoredLog[] = [
  log({ event: "HandOpened", handId: 18446744073709551615n, seat: null, amount: null, owners: [addr(1), addr(2)] }),
  log({ logIndex: 1, txHash: "0xb", amount: 340282366920938463463374607431768211455n }),
  log({ logIndex: 0, blockNumber: 11n, txHash: "0xc", event: "HandSettled" }),
];

let db: Db;
beforeEach(async () => {
  db = await freshDb();
  await ensureSchema(db);
});
afterEach(() => db.close());

const dump = async (from: Db): Promise<unknown> => ({
  logs: await from.query("select *, amount::text from admin_chain_logs order by block_number, log_index"),
  players: await from.query("select * from admin_chain_hand_players order by player"),
  txs: await from.query("select * from admin_chain_txs order by tx_hash"),
  cursor: await from.query("select * from admin_chain_cursor"),
});
const size = async (name: string): Promise<number> => (await db.query<{ n: number }>(`select count(*)::int as n from ${name}`))[0]?.n ?? -1;

describe("writeRange", () => {
  it("stores the logs, the players dealt in, one row per transaction with its kind, and the cursor", async () => {
    await writeRange(db, cursor(12n), LOGS);
    expect([await size("admin_chain_logs"), await size("admin_chain_hand_players"), await size("admin_chain_txs")]).toEqual([3, 2, 3]);
    expect((await db.query<{ kind: string }>("select kind from admin_chain_txs order by tx_hash")).map((r) => r.kind)).toEqual(["open", "action", "settle"]);
    expect(await readCursor(db, VAULT)).toEqual(cursor(12n));
    expect(await readCursor(db, addr(99))).toBeNull();
    const [big] = await db.query<{ amount: string }>("select amount::text as amount from admin_chain_logs where log_index = 1");
    expect(big?.amount).toBe("340282366920938463463374607431768211455");
  });

  it("changes nothing when a range is stored twice", async () => {
    await writeRange(db, cursor(12n), LOGS);
    const once = await dump(db);
    await writeRange(db, cursor(12n), LOGS);
    expect(await dump(db)).toEqual(once);
  });

  it("leaves no partial rows and the cursor where it was after a failure in the middle", async () => {
    await writeRange(db, cursor(10n), []);
    const before = await dump(db);
    for (const failAt of [1, 2, 3, 4]) {
      let calls = 0;
      const broken: Db = {
        ...db,
        query: (sql, params) => db.query(sql, params),
        exec: (sql) => db.exec(sql),
        transaction: (fn) =>
          db.transaction((tx) =>
            fn({ ...tx, query: <T>(sql: string, params?: unknown[]) => (++calls === failAt ? Promise.reject(new Error("broke")) : tx.query<T>(sql, params)) }),
          ),
      };
      await expect(writeRange(broken, cursor(12n), LOGS)).rejects.toThrow("broke");
      expect(await dump(db)).toEqual(before);
    }
  });
});

describe("filling transactions", () => {
  it("lists those without time or receipt, oldest first, and fills a whole block's time at once", async () => {
    await writeRange(db, cursor(12n), LOGS);
    expect((await pendingTxs(db, VAULT, 10)).map((t) => [t.txHash, t.blockNumber, t.timed, t.sent])).toEqual([
      ["0xa", 10n, false, false],
      ["0xb", 10n, false, false],
      ["0xc", 11n, false, false],
    ]);
    await setBlockTime(db, VAULT, 10n, new Date("2026-12-24T09:00:00Z"));
    await setReceipt(db, VAULT, "0xa", { gasUsed: 21000n, gasPrice: 7n, from: "0xAB00000000000000000000000000000000000000" });
    expect((await pendingTxs(db, VAULT, 10)).map((t) => [t.txHash, t.timed])).toEqual([
      ["0xb", true],
      ["0xc", false],
    ]);
    const [a] = await db.query<{ sender: string; fee: string }>("select sender, fee_wei::text as fee from admin_chain_txs where tx_hash = '0xa'");
    expect(a).toEqual({ sender: "0xab00000000000000000000000000000000000000", fee: "147000" });
    expect(await pendingTxs(db, VAULT, 1)).toHaveLength(1);
  });

  it("takes the time from the log when the node gave one", async () => {
    await writeRange(db, cursor(12n), [log({ blockTime: new Date("2026-12-24T08:00:00Z") })]);
    expect((await pendingTxs(db, VAULT, 10)).map((t) => t.timed)).toEqual([true]);
  });
});
