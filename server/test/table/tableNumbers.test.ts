// A replacement table keeps the number people know (TABLE_NUMBERS): the id stays in everything technical.
import type { ApiResponse, LobbyTableView } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config";
import { buildApp } from "../../src/http/app";
import { handsRepo } from "../../src/repos/hands";
import { statsRepo } from "../../src/repos/stats";
import type { HandRecord } from "../../src/stats/types";
import { TableHub } from "../../src/table/hub";
import type { TableLoop } from "../../src/table/tableLoop";
import { addr, freshDb } from "../helpers";
import { LEDGER } from "./fakeLedger";
import { setup } from "./harness";

const ENV = {
  DATABASE_URL: "pglite:memory",
  WEB_ORIGIN: "http://localhost:3000",
  TELCOIN_NETWORK: "adiri",
  TABLE_IDS: "4,9,11,17",
  HAND_LEDGER_ADDRESS: LEDGER,
  PLAYER_VAULT_ADDRESS: LEDGER,
  COMPLIANCE_REGISTRY_ADDRESS: LEDGER,
  RELAYER_PRIVATE_KEY: `0x${"1".repeat(64)}`,
};
const NUMBERS = new Map([[11, 1], [17, 8]]);

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const run of cleanup.splice(0).reverse()) await run();
});

describe("TABLE_NUMBERS", () => {
  const read = (value?: string) => loadConfig({ ...ENV, TABLE_NUMBERS: value }).table?.tableNumbers;

  it("is empty when nothing is replaced, and else maps a table id to the number shown", () => {
    expect(read()).toEqual(new Map());
    expect(read("")).toEqual(new Map());
    expect(read("11:1, 17:8")).toEqual(NUMBERS);
  });

  it.each([
    ["a table that is not served", "12:2", /not in TABLE_IDS/],
    ["a table listed twice", "11:1,11:2", /listed twice/],
    ["a number given twice", "11:1,17:1", /number 1/],
    ["the id of another table in service", "17:4", /number 4/],
    ["something that is no number", "17:x", /tableId:number/],
    ["a number under 1", "17:0", /tableId:number/],
    ["another number for a tournament table", "9:19", /tournament/],
    ["a tournament table's number for a cash table", "11:10", /tournament/],
  ])("refuses %s", (_what, value, message) => {
    expect(() => read(value)).toThrow(message);
  });
});

describe("the public table list", () => {
  it("names a replacement by its number, keeps its id and lists by number", async () => {
    const replaced = setup([], { table: 17, number: 8 });
    const plain = setup([], { table: 9 });
    const loops = new Map<number, TableLoop>([[9, plain.loop], [17, replaced.loop]]);
    for (const s of [plain, replaced]) await s.loop.start();
    cleanup.push(() => plain.loop.stop(0), () => replaced.loop.stop(0));
    const db = await freshDb();
    const app = await buildApp({
      config: loadConfig({ DATABASE_URL: "pglite:memory", WEB_ORIGIN: "http://localhost:3000", TELCOIN_NETWORK: "adiri" }),
      db,
      tables: {
        hub: new TableHub({ chain: replaced.ledger, loops, identity: async () => null }),
        loops,
        webOrigin: "http://localhost:3000",
        info: { chainId: 2017, contracts: { complianceRegistry: LEDGER, playerVault: LEDGER, handLedger: LEDGER }, explorerUrl: null, publicWsUrl: null },
      },
    });
    cleanup.push(() => db.close(), () => app.close());
    const body = (await app.inject({ method: "GET", url: "/api/tables" })).json() as ApiResponse<LobbyTableView[]>;
    if (!body.success) throw new Error("not a success");
    expect(body.data.map((t) => [t.id, t.number, t.name])).toEqual([
      [17, 8, "Table 8"],
      [9, undefined, "Table 9"],
    ]);
    expect(replaced.loop.state()).toMatchObject({ table: 17, number: 8 });
    expect("number" in plain.loop.state()).toBe(false);
  });
});

describe("the number in the history", () => {
  it("shows an old table's hands and its replacement's under the same number", async () => {
    const db = await freshDb();
    cleanup.push(() => db.close());
    const [winner, loser] = [addr(1), addr(2)];
    const hand = (handId: string, tableId: string): HandRecord => ({
      handId,
      tableId,
      endedAt: new Date(),
      bigBlindWei: 100n,
      lastStreetDealt: "preflop",
      seats: [{ seat: 0, player: loser }, { seat: 1, player: winner }],
      actions: [
        { street: "preflop", seat: 0, type: "postSmallBlind", amountWei: 50n },
        { street: "preflop", seat: 1, type: "postBigBlind", amountWei: 100n },
        { street: "preflop", seat: 0, type: "fold", amountWei: 0n },
      ],
      showdownSeats: [],
      results: [
        { seat: 0, committedWei: 50n, collectedWei: 0n },
        { seat: 1, committedWei: 100n, collectedWei: 150n },
      ],
      rakeWei: 0n,
    });
    const stats = statsRepo(db, new Set(), NUMBERS);
    await stats.ingestHand(hand("1", "ledger:8"), "chain");
    await stats.ingestHand(hand("2", "ledger:17"), "chain");
    const { hands } = await handsRepo(db, NUMBERS).myHands(winner, 10, null);
    expect(hands.map((h) => [h.tableId, h.tableNumber])).toEqual([
      ["ledger:17", 8],
      ["ledger:8", 8],
    ]);
    // The largest pot of the day is the later of two equal ones: the replacement's.
    expect((await stats.recap()).largestPot?.tableNumber).toBe(8);
  });
});
