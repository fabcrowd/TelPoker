// The /admin/chain page: every tile, chart number and day row on rows put in by hand, several deployments, nothing timed,
// no tables at all, and the escaping of what the address bar says.
import { ADIRI_DISPLAY_UNIT, formatUnitAmount } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildAdminApp } from "../../src/admin/app";
import { chainPage } from "../../src/admin/chain/page";
import { ensureSchema, setReceipt, writeRange, type Cursor, type StoredLog } from "../../src/admin/chain/store";
import type { Db } from "../../src/db/types";
import { seedChainPreview } from "../../scripts/lib/chainPreview";
import { addr, freshDb } from "../helpers";

const PASSWORD = "correct-horse-battery-staple";
const authorization = `Basic ${Buffer.from(`admin:${PASSWORD}`).toString("base64")}`;
const NOW = Date.parse("2026-12-24T12:00:00Z");
const VAULT = addr(5);
const RELAYER = addr(0xaaa);
const UNIT = 100_000_000_000n;
const chips = (n: bigint): string => formatUnitAmount(n * UNIT, ADIRI_DISPLAY_UNIT);

let db: Db;
beforeEach(async () => {
  db = await freshDb();
});
afterEach(() => db.close());

async function open(query = "", tableNumbers?: ReadonlyMap<number, number>): Promise<{ status: number; body: string }> {
  const app = buildAdminApp({
    db, tableNumbers, password: PASSWORD, serverUrl: "http://127.0.0.1:1", houseBots: new Set(), modules: [chainPage], now: () => NOW,
    serverStatus: async () => ({ ready: null, tables: null, claimWei: null }),
  });
  const res = await app.inject({ url: `/admin/chain${query}`, headers: { authorization } });
  await app.close();
  return { status: res.statusCode, body: res.body };
}

const tileOf = (body: string, label: string): [string, string] => {
  const match = body.match(new RegExp(`<dt>${label}</dt><dd class="value">([^<]*)</dd><dd class="muted">([\\s\\S]*?)</dd>`));
  return [match?.[1] ?? "missing", match?.[2] ?? "missing"];
};
const cells = (row: string): string[] => [...row.matchAll(/<t[hd][^>]*>([^<]*)<\/t[hd]>/g)].map((m) => m[1] as string);
/** The rows of the table under the chart or heading with this caption. */
const rowsAfter = (body: string, caption: string): string[][] => {
  const from = body.indexOf(`>${caption}<`);
  const table = body.slice(body.indexOf("<tbody>", from), body.indexOf("</tbody>", from));
  return from < 0 ? [] : table.split("<tr>").slice(1).map(cells);
};

const cursor = (vault: string, readAt: number): Cursor => ({ vault, ledger: addr(6), registry: addr(7), firstBlock: 1n, nextBlock: 901n, headBlock: 950n, readAt: new Date(readAt) });

let logIndex = 0;
const log = (event: string, txHash: string, at: string | null, extra: Partial<StoredLog> = {}): StoredLog => ({
  contract: "ledger", event, tableId: null, handId: null, player: null, seat: null, amount: null, blockNumber: 2n, logIndex: logIndex++, txHash,
  blockTime: at === null ? null : new Date(at), ...extra,
});

/** Two days of one hand each and one transaction not timed yet. */
async function fill(): Promise<void> {
  const d1 = "2026-12-23T23:59:59Z";
  const d2 = "2026-12-24T00:00:00Z";
  const c = (n: bigint): bigint => n * UNIT;
  await ensureSchema(db);
  await writeRange(db, cursor(VAULT, NOW - 60_000), [
    log("Deposited", "t1", d1, { player: addr(1), amount: c(1000n) }),
    log("HandOpened", "t2", d1, { handId: 1n, owners: [addr(1), addr(2)] }),
    log("HandFeeCharged", "t3", d1, { handId: 1n, amount: c(4n) }),
    log("HandSettled", "t4", d1, { handId: 1n, amount: c(3n) }),
    log("BoughtIn", "t5", d2, { amount: c(200n) }),
    log("HandOpened", "t6", d2, { handId: 2n, owners: [addr(2), addr(3)] }),
    log("HandFeeCharged", "t7", d2, { handId: 2n, amount: c(6n) }),
    log("HandVoided", "t8", d2, { handId: 2n }),
    log("HandFeeRefunded", "t8", d2, { handId: 2n, amount: c(6n) }),
    log("SeatPaid", "t9", d2, { amount: c(150n) }),
    log("Withdrawn", "t10", d2, { amount: c(70n) }),
    log("RakeSwept", "t11", d2, { amount: c(2n) }),
    log("HandFeesClaimed", "t12", null, { amount: c(4n) }),
  ]);
  // t1 and t10 are the player's own; the rest is the relayer's. t12 has no receipt yet.
  for (let i = 1; i <= 11; i++)
    await setReceipt(db, VAULT, `t${i}`, { gasUsed: 1000n, gasPrice: 7n, from: i === 1 || i === 10 ? addr(1) : RELAYER });
}

describe("the chain page", () => {
  it("says how far the reader is, and shows every tile", async () => {
    await fill();
    const { status, body } = await open();
    expect(status).toBe(200);
    expect(body).toContain("Read up to block 900");
    expect(body).toContain("head 950");
    expect(body).toContain("2026-12-24 11:59");
    expect(body).toContain("1 transaction waits for its receipt");
    expect(body).not.toContain('class="warn"');
    const expected: Record<string, string> = {
      "Transactions": "12", "Hands opened": "2", "Hands settled": "1", "Hands voided": "1", "Transactions per settled hand": "12.0",
      "Events per settled hand": "13.0", "Rake taken at settle": chips(3n), "Rake swept": chips(2n), "Hand fees charged": chips(10n),
      "Hand fees refunded": chips(6n), "Hand fees claimed": chips(4n), "Deposits": "1", "Withdrawals": "1", "Buy-ins": "1", "Seat payouts": "1",
      "Gas used": "11,000", "Network fees paid": "77,000 wei", "Relayer&#39;s network fees": "63,000 wei", "Players dealt into a hand": "3",
      "Wallets that sent a transaction": "2",
    };
    for (const [label, value] of Object.entries(expected)) expect([label, tileOf(body, label)[0]]).toEqual([label, value]);
    expect(tileOf(body, "Deposits")[1]).toContain(chips(1000n));
    expect(tileOf(body, "Withdrawals")[1]).toContain(chips(70n));
    expect(tileOf(body, "Buy-ins")[1]).toContain(chips(200n));
    expect(tileOf(body, "Seat payouts")[1]).toContain(chips(150n));
    expect(tileOf(body, "Relayer&#39;s network fees")[1]).toContain(chips(4n));
    expect(tileOf(body, "Relayer&#39;s network fees")[1]).toContain("sender of the most transactions");
  });

  it("charts the last 30 days and the kinds, with their numbers, and tables the last 14 days", async () => {
    await fill();
    const { body } = await open();
    const perDay = rowsAfter(body, "Transactions per day, last 30 days");
    expect(perDay).toHaveLength(30);
    expect(perDay.slice(-2)).toEqual([["2026-12-23", "4"], ["2026-12-24", "7"]]);
    expect(perDay[0]).toEqual(["2026-11-25", "0"]);
    expect(rowsAfter(body, "Hands settled per day, last 30 days").slice(-2)).toEqual([["2026-12-23", "1"], ["2026-12-24", "0"]]);
    expect(Object.fromEntries(rowsAfter(body, "Transactions by kind"))).toEqual({
      "open": "2", "deposit": "1", "start": "2", "settle": "1", "buy-in": "1", "void": "1", "leave": "1", "withdrawal": "1", "rake-sweep": "1", "fee-claim": "1",
    });
    const days = rowsAfter(body, "Last 14 days");
    expect(days).toHaveLength(14);
    expect(days[0]).toEqual(["2026-12-24", "7", "0", chips(0n), chips(6n), chips(0n), chips(70n), "7,000", "49,000", "2"]);
    expect(days[1]).toEqual(["2026-12-23", "4", "1", chips(3n), chips(4n), chips(1000n), chips(0n), "4,000", "28,000", "2"]);
    expect(body).toContain("1 transaction is not timed yet");
  });

  it("says which transactions the gas and fee figures cover while some wait for their receipt", async () => {
    await fill();
    const { body } = await open();
    for (const label of ["Gas used", "Network fees paid", "Network fee per settled hand"]) expect(tileOf(body, label)[1]).toContain("of the 11 transactions with a receipt");
    // Two of the eleven receipts are the player's own.
    expect(tileOf(body, "Relayer&#39;s network fees")[1]).toContain("of the relayer's 9 transactions with a receipt");
    expect(tileOf(body, "Relayer&#39;s network fees")[1]).toContain("hand fees claimed cover all transactions, so the two are not comparable until every receipt is read");
    const note = body.match(/<p class="note">([^<]*)<\/p>/)?.[1] ?? "missing";
    expect(note).toContain("gas and fee columns");
    expect(note).toBe("1 transaction in all still waits for its receipt, so the gas and fee columns may be low.");
    expect(body.indexOf('<p class="note">')).toBeGreaterThan(body.indexOf("Last 14 days"));
    expect(body.indexOf('<p class="note">')).toBeLessThan(body.indexOf("<th>Day (UTC)</th><th class=\"num\">Transactions</th><th class=\"num\">Hands settled</th>"));
  });

  it("drops the warnings about comparing once every receipt is read", async () => {
    await fill();
    await setReceipt(db, VAULT, "t12", { gasUsed: 1000n, gasPrice: 7n, from: RELAYER });
    const { body } = await open();
    for (const label of ["Gas used", "Network fees paid", "Network fee per settled hand"]) expect(tileOf(body, label)[1]).toContain("of the 12 transactions with a receipt");
    expect(tileOf(body, "Relayer&#39;s network fees")[1]).toContain("of the relayer's 10 transactions with a receipt");
    expect(body).not.toContain("not comparable");
    expect(body).not.toContain('class="note"');
  });

  it("shortens the relayer's address, keeps the full one in its title, and says who sends", async () => {
    await fill();
    const { body } = await open();
    expect(tileOf(body, "Relayer&#39;s network fees")[1]).toContain(`<span title="${RELAYER}">0x0000…0aaa</span>`);
    expect(tileOf(body, "Wallets that sent a transaction")[1]).toBe("nearly every transaction is sent by the relayer");
  });

  /** Two tables: two hands settled at the first, one voided at the second. The last transaction has no receipt. */
  async function fillTables(claimed: bigint): Promise<void> {
    const at = "2026-12-24T01:00:00Z";
    const c = (n: bigint): bigint => n * UNIT;
    const started = (tx: string, handId: bigint, fee: bigint): StoredLog[] => [log("HandStarted", tx, at, { handId }), log("HandFeeCharged", tx, at, { handId, amount: c(fee) })];
    await ensureSchema(db);
    await writeRange(db, cursor(VAULT, NOW), [
      log("HandOpened", "a", at, { tableId: 1, handId: 1n, owners: [addr(1), addr(2)] }),
      ...started("b", 1n, 8n),
      log("HandSettled", "c", at, { handId: 1n, amount: c(3n) }),
      log("HandOpened", "d", at, { tableId: 2, handId: 2n, owners: [addr(2), addr(3)] }),
      ...started("e", 2n, 6n),
      log("HandVoided", "f", at, { handId: 2n }),
      log("HandFeeRefunded", "f", at, { handId: 2n, amount: c(6n) }),
      log("HandOpened", "g", at, { tableId: 1, handId: 3n, owners: [addr(1), addr(3)] }),
      ...started("h", 3n, 4n),
      log("HandSettled", "i", at, { handId: 3n, amount: c(2n) }),
      log("HandFeesClaimed", "j", at, { tableId: 1, amount: c(claimed) }),
    ]);
    const gas = { a: 100n, b: 201n, c: 300n, d: 101n, e: 200n, f: 400n, g: 102n, h: 202n, i: 301n };
    for (const [tx, gasUsed] of Object.entries(gas)) await setReceipt(db, VAULT, tx, { gasUsed, gasPrice: 7n, from: RELAYER });
  }

  it("tables each kind of transaction with its share, gas and fee", async () => {
    await fillTables(5n);
    const { body } = await open();
    expect(rowsAfter(body, "By kind of transaction")).toEqual([
      ["open", "3", "30.0%", "3", "101", "303", "2,121"],
      ["start", "3", "30.0%", "3", "201", "603", "4,221"],
      ["settle", "2", "20.0%", "2", "301", "601", "4,207"],
      ["fee-claim", "1", "10.0%", "0", "–", "0", "0"],
      ["void", "1", "10.0%", "1", "400", "400", "2,800"],
    ]);
  });

  it("tables each table's hands, rake, fees and players", async () => {
    await fillTables(5n);
    const { body } = await open();
    expect(rowsAfter(body, "By table")).toEqual([
      ["1", "2", "2", "0", chips(5n), chips(12n), "3"],
      ["2", "1", "0", "1", chips(0n), chips(6n), "2"],
    ]);
  });

  it("shows the fees per transaction and per hand, and what is not claimed yet", async () => {
    await fillTables(5n);
    const { body } = await open();
    // 13,349 wei over 9 receipts; times 10 transactions over 2 settled hands.
    expect(tileOf(body, "Network fee per transaction")[0]).toBe("1,483 wei");
    expect(tileOf(body, "Network fee per settled hand")[0]).toBe("7,416 wei");
    expect(tileOf(body, "Network fee per settled hand")[1]).toContain("average fee times the transactions per settled hand");
    expect(tileOf(body, "Hand fee per hand")[0]).toBe(chips(6n));
    expect(tileOf(body, "Hand fees not yet claimed")[0]).toBe(chips(7n));
    // A fee is charged when a hand starts and can be claimed only once it is settled.
    expect(tileOf(body, "Hand fees not yet claimed")[1]).toContain("fees held for hands that are still open");
  });

  it("never shows a negative amount to claim, and a dash for what has nothing to divide by", async () => {
    await fillTables(100n);
    expect(tileOf((await open()).body, "Hand fees not yet claimed")[0]).toBe(chips(0n));
    await db.query("delete from admin_chain_logs");
    await db.query("delete from admin_chain_txs");
    const { body } = await open();
    for (const label of ["Network fee per transaction", "Network fee per settled hand", "Hand fee per hand"]) expect([label, tileOf(body, label)[0]]).toEqual([label, "–"]);
  });

  it("warns when the last read is more than 10 minutes old, and offers each deployment", async () => {
    await ensureSchema(db);
    await writeRange(db, cursor(VAULT, NOW - 11 * 60_000), [log("Deposited", "a", null, { amount: 1n })]);
    await writeRange(db, cursor(addr(8), NOW - 86_400_000), []);
    const first = await open();
    expect(first.body).toContain('class="warn"');
    expect(first.body).toContain(`href="/admin/chain?vault=${addr(8)}"`);
    expect(tileOf(first.body, "Transactions")[0]).toBe("1");
    const other = await open(`?vault=${addr(8).toUpperCase().replace("0X", "0x")}`);
    expect(tileOf(other.body, "Transactions")[0]).toBe("0");
    expect(tileOf(other.body, "Transactions per settled hand")[0]).toBe("–");
  });

  it("opens with nothing timed yet", async () => {
    await ensureSchema(db);
    await writeRange(db, cursor(VAULT, NOW), [log("Deposited", "a", null, { amount: UNIT })]);
    const { status, body } = await open();
    expect(status).toBe(200);
    expect(tileOf(body, "Transactions")[0]).toBe("1");
    expect(body).toContain("1 transaction is not timed yet");
    expect(rowsAfter(body, "Transactions per day, last 30 days").every((r) => r[1] === "0")).toBe(true);
    expect(tileOf(body, "Relayer&#39;s network fees")[0]).toBe("–");
  });

  it("opens with no tables at all, and with tables but no deployment", async () => {
    expect(await open()).toMatchObject({ status: 200 });
    expect((await open()).body).toContain("The reader has not run yet");
    await ensureSchema(db);
    expect((await open()).body).toContain("The reader has not run yet");
  });

  it("escapes what the vault query says", async () => {
    await fill();
    const { status, body } = await open(`?vault=${encodeURIComponent('"><img src=x>')}`);
    expect(status).toBe(200);
    expect(body).not.toContain("<img");
    expect(body).toContain("&quot;&gt;&lt;img src=x&gt;");
    expect(tileOf(body, "Transactions")[0]).toBe("12");
    expect((await open("?vault=a&vault=b")).status).toBe(200);
  });
});

describe("the preview's made-up chain", () => {
  it("has every kind, some without a receipt, and is the same every time", async () => {
    await seedChainPreview(db, VAULT, NOW);
    const read = () => db.query("select * from admin_chain_txs order by tx_hash");
    const first = await read();
    await seedChainPreview(db, VAULT, NOW);
    expect(await read()).toEqual(first);
    expect(first.length).toBeGreaterThan(300);
    const kinds = await db.query<{ kind: string }>("select distinct kind from admin_chain_txs order by kind");
    expect(kinds.map((k) => k.kind)).toEqual(["action", "blind", "buy-in", "deal", "deposit", "fee-claim", "leave", "open", "operator", "other", "rake-sweep", "session-key", "settle", "start", "void", "withdrawal"]);
    const [n] = await db.query<{ waiting: number; late: number }>(
      "select count(*) filter (where sender is null)::int as waiting, count(*) filter (where block_time > $1)::int as late from admin_chain_txs",
      [new Date(NOW).toISOString()],
    );
    expect(n?.waiting).toBeGreaterThan(0);
    expect(n?.late).toBe(0);
    const page = await open();
    expect(page.status).toBe(200);
    expect(rowsAfter(page.body, "By table").map((r) => r[0])).toEqual(["1", "2"]);
    // Table 1 replaced by table 2 (TABLE_NUMBERS 2:1).
    const replaced = await open("", new Map([[2, 1]]));
    expect(rowsAfter(replaced.body, "By table").map((r) => r[0])).toEqual(["Table 1 (id 1, replaced)", "Table 1 (id 2)"]);
  });
});
