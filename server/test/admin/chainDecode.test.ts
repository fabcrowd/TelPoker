// The chain reader's decoding: each event of the three contracts to its row, the kind of each transaction shape, and the
// rule that nothing of a hand's content reaches the database.
import { complianceRegistryAbi, handLedgerAbi, playerVaultAbi } from "@telcoinpoker/shared";
import { encodeAbiParameters, encodeEventTopics, type Abi, type AbiEvent, type AbiParameter, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { decodeLog, kindOfTx, type ContractName } from "../../src/admin/chain/decode";
import { ensureSchema, writeRange } from "../../src/admin/chain/store";
import { addr, freshDb } from "../helpers";

const ABIS: Record<ContractName, Abi> = { ledger: handLedgerAbi as Abi, vault: playerVaultAbi as Abi, registry: complianceRegistryAbi as Abi };

function zero(p: AbiParameter): unknown {
  if (p.type === "tuple") return Object.fromEntries((p as unknown as { components: AbiParameter[] }).components.map((c) => [c.name, zero(c)]));
  if (p.type === "address") return addr(0);
  if (p.type.endsWith("[]")) return [];
  if (p.type.startsWith("bytes")) return p.type === "bytes" ? "0x" : `0x${"00".repeat(32)}`;
  return p.type === "bool" ? false : 0n;
}

function raw(contract: ContractName, eventName: string, args: Record<string, unknown>): { topics: Hex[]; data: Hex } {
  const event = ABIS[contract].find((e): e is AbiEvent => e.type === "event" && e.name === eventName);
  if (event === undefined) throw new Error(`no event ${eventName}`);
  const value = (p: AbiParameter): unknown => args[p.name ?? ""] ?? zero(p);
  const topics = encodeEventTopics({ abi: [event], args: Object.fromEntries(event.inputs.filter((i) => i.indexed).map((i) => [i.name, value(i)])) }) as Hex[];
  const rest = event.inputs.filter((i) => !i.indexed);
  return { topics, data: encodeAbiParameters(rest, rest.map(value)) };
}

const who = addr(0xab);
const row = (contract: ContractName, event: string, extra: object = {}) => ({ contract, event, tableId: null, handId: null, player: null, seat: null, amount: null, ...extra });
const decode = (contract: ContractName, event: string, args: Record<string, unknown> = {}) => decodeLog(contract, raw(contract, event, args));

describe("decodeLog", () => {
  it.each([
    ["ledger", "HandStarted", { handId: 7n, playerSeeds: [] }, { handId: 7n }],
    ["ledger", "BlindPosted", { handId: 7n, seat: 2, kind: 1, amount: 50n }, { handId: 7n, seat: 2, amount: 50n }],
    ["ledger", "StreetDealt", { handId: 7n, street: 1, data: "0x010203" }, { handId: 7n }],
    ["ledger", "Acted", { handId: 7n, seq: 1, seat: 3, action: 3, amount: 900n, moved: 400n, timedOut: false }, { handId: 7n, seat: 3, amount: 400n }],
    ["ledger", "HandSettled", { handId: 7n, rake: 11n, uncalled: 5n, payouts: [99n] }, { handId: 7n, amount: 11n }],
    ["ledger", "HandVoided", { handId: 7n, reason: 1, refunds: [99n] }, { handId: 7n }],
    ["ledger", "HandFeeCharged", { handId: 7n, feePerSeat: 100n, seats: 3 }, { handId: 7n, amount: 300n }],
    ["ledger", "HandFeeRefunded", { handId: 7n, feePerSeat: 100n, seats: 2 }, { handId: 7n, amount: 200n }],
    ["ledger", "BoughtIn", { table: 4, seat: 1, owner: who, amount: 1000n }, { tableId: 4, seat: 1, player: who, amount: 1000n }],
    ["ledger", "LeaveRequested", { table: 4, seat: 1, owner: who, immediate: true }, { tableId: 4, seat: 1, player: who }],
    ["ledger", "SeatPaid", { table: 4, seat: 1, owner: who, amount: 800n }, { tableId: 4, seat: 1, player: who, amount: 800n }],
    ["ledger", "RakeSwept", { table: 4, treasury: addr(9), amount: 12n }, { tableId: 4, amount: 12n }],
    ["ledger", "HandFeesClaimed", { table: 4, relayer: addr(9), amount: 13n }, { tableId: 4, amount: 13n }],
    ["ledger", "TableCreated", { table: 4 }, { tableId: 4 }],
    ["ledger", "BlindsChanged", { table: 4, level: 1, smallBlind: 1n, bigBlind: 2n }, { tableId: 4 }],
    ["vault", "Deposited", { owner: who, amount: 5n }, { player: who, amount: 5n }],
    ["vault", "Withdrawn", { owner: who, amount: 6n }, { player: who, amount: 6n }],
    ["vault", "DebitedToTable", { owner: who, amount: 7n }, { player: who, amount: 7n }],
    ["vault", "CreditedFromTable", { owner: who, amount: 8n }, { player: who, amount: 8n }],
    ["vault", "SessionKeyAuthorized", { owner: who, key: addr(0xcc), expiry: 9n }, { player: who }],
    ["vault", "SessionKeyRevoked", { owner: who, key: addr(0xcc) }, { player: who }],
    ["vault", "NonceUsed", { owner: who, nonce: 1n }, { player: who }],
    ["vault", "NonceCancelled", { owner: who, nonce: 1n }, { player: who }],
    ["vault", "TableVaultSet", { tableVault: addr(5) }, {}],
    ["vault", "Paused", {}, {}],
    ["vault", "Unpaused", {}, {}],
    ["registry", "FlagsSet", { who, flags: 1, previous: 0 }, { player: who }],
  ] as const)("%s %s", (contract, event, args, expected) => {
    expect(decode(contract, event, args)).toEqual(row(contract, event, expected));
  });

  it("gives HandOpened its table, hand and the owners dealt in, in lower case", () => {
    // viem gives a decoded address back with its checksum capitals.
    const owners = ["0xabcdef0000000000000000000000000000000001", addr(2)];
    const got = decode("ledger", "HandOpened", { table: 1, handId: 8n, seats: [0, 1], owners, keys: [addr(3), addr(4)], stacks: [1n, 2n] });
    expect(got).toEqual(row("ledger", "HandOpened", { tableId: 1, handId: 8n, owners }));
  });

  it("covers every event of the three ABIs", () => {
    for (const [name, abi] of Object.entries(ABIS))
      for (const e of abi) if (e.type === "event") expect([e.name, decodeLog(name as ContractName, raw(name as ContractName, e.name, {}))?.event]).toEqual([e.name, e.name]);
  });

  it("skips what it cannot decode", () => {
    expect(decodeLog("ledger", { topics: [`0x${"12".repeat(32)}`], data: "0x" })).toBeNull();
    expect(decodeLog("ledger", { topics: [], data: "0x" })).toBeNull();
    expect(decodeLog("vault", raw("ledger", "HandStarted", { handId: 1n, playerSeeds: [] }))).toBeNull();
  });
});

describe("kindOfTx", () => {
  it.each([
    [["HandOpened"], "open"],
    [["HandStarted", "HandFeeCharged"], "start"],
    [["BlindPosted"], "blind"],
    [["StreetDealt"], "deal"],
    [["Acted"], "action"],
    [["HandSettled", "SeatPaid", "CreditedFromTable"], "settle"],
    [["HandVoided", "HandFeeRefunded", "SeatPaid", "CreditedFromTable"], "void"],
    [["NonceUsed", "BoughtIn", "DebitedToTable"], "buy-in"],
    [["NonceUsed", "LeaveRequested", "SeatPaid", "CreditedFromTable"], "leave"],
    [["LeaveRequested"], "leave"],
    [["SeatPaid", "CreditedFromTable"], "leave"],
    [["CreditedFromTable"], "leave"],
    [["Deposited"], "deposit"],
    [["Deposited", "SessionKeyAuthorized"], "deposit"],
    [["Withdrawn"], "withdrawal"],
    [["SessionKeyAuthorized"], "session-key"],
    [["SessionKeyRevoked"], "session-key"],
    [["RakeSwept"], "rake-sweep"],
    [["HandFeesClaimed"], "fee-claim"],
    [["TableCreated"], "operator"],
    [["BlindsChanged"], "operator"],
    [["FlagsSet"], "operator"],
    [["Paused"], "operator"],
    [["Unpaused"], "operator"],
    [["TableVaultSet"], "operator"],
    [["NonceCancelled"], "other"],
    [["NonceUsed"], "other"],
  ])("%j is %s", (events, kind) => {
    // Given out of order: the log index decides, not the order of the array.
    expect(kindOfTx(events.map((event, logIndex) => ({ event, logIndex })).reverse())).toBe(kind);
  });
});

describe("no hand content in the database", () => {
  it("stores no seed, seed hash, commitment, card, key or payout of the logs that carry them", async () => {
    const hex = (byte: string): Hex => `0x${byte.repeat(32)}`;
    const key = addr(0xc0ffee);
    const logs = [
      ["HandOpened", { table: 1, handId: 8n, seedHash: hex("a1"), seats: [0], owners: [addr(1)], keys: [key], stacks: [777777777n] }],
      ["HandStarted", { handId: 8n, playerSeeds: [hex("b2")] }],
      ["StreetDealt", { handId: 8n, street: 0, data: encodeAbiParameters([{ type: "bytes32[]" }], [[hex("c3")]]) }],
      ["StreetDealt", { handId: 8n, street: 1, data: "0x0a1b2c" }],
      ["HandSettled", { handId: 8n, serverSeed: hex("d4"), rake: 3n, uncalled: 0n, payouts: [888888888n] }],
    ] as const;
    const db = await freshDb();
    try {
      await ensureSchema(db);
      const decoded = logs.map(([event, args], logIndex) => {
        const got = decode("ledger", event, args);
        if (got === null) throw new Error("not decoded");
        return { ...got, blockNumber: 1n, logIndex, txHash: `0x${"0".repeat(63)}${logIndex}` };
      });
      await writeRange(db, { vault: addr(5), ledger: addr(6), registry: addr(7), firstBlock: 1n, nextBlock: 2n, headBlock: 2n, readAt: new Date(0) }, decoded);
      const stored: unknown[] = [];
      for (const name of ["admin_chain_cursor", "admin_chain_logs", "admin_chain_hand_players", "admin_chain_txs"]) stored.push(await db.query(`select * from ${name}`));
      const text = JSON.stringify(stored, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v)).toLowerCase();
      expect(text).toContain(addr(1));
      for (const secret of ["a1".repeat(32), "b2".repeat(32), "c3".repeat(32), "d4".repeat(32), "0a1b2c", key.slice(2), "777777777", "888888888"]) expect(text).not.toContain(secret);
    } finally {
      await db.close();
    }
  });
});
