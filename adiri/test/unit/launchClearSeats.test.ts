// launch:clear-seats against a fake chain: reads are answered from a small model, and the calls the command sends change it.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, zeroAddress, type Address, type PublicClient } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clearSeats, type ClearSeatsDeps } from "../../src/launch/clearSeats.js";
import type { ClearSeatsOptions } from "../../src/launch/clearSeatsPlan.js";
import { configHash, loadLaunchConfig } from "../../src/launch/config.js";
import { createLaunchKeys, type LaunchAddresses } from "../../src/launch/keys.js";
import { LAUNCH_CONFIG_FILE, type LaunchTarget } from "../../src/launch/paths.js";
import { recordText, type LaunchRecord } from "../../src/launch/record.js";
import { ADIRI } from "../../src/network.js";
import type { Call } from "../../src/table/chain.js";

const dir = mkdtempSync(join(tmpdir(), "adiri-clear-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const addr = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
const target: LaunchTarget = { mode: "fork", keyDir: join(dir, "keys"), recordFile: join(dir, "deployment.adiri.json"), resultsDir: join(dir, "results") };
const otherKeys = join(dir, "other-keys");
const options: ClearSeatsOptions = { target, dryRun: false, maxWaitMinutes: 20 };
const NOW = 1_700_000_000;
const RICH = 10n ** 18n;

let roles: LaunchAddresses;
beforeAll(() => {
  roles = createLaunchKeys(target.keyDir).addresses;
  createLaunchKeys(otherKeys);
  const record: LaunchRecord = {
    network: "adiri", mode: "fork", chainId: ADIRI.chainId, revision: 2, configHash: configHash(config), deployedAt: "2026-12-23T12:00:00.000Z", deploymentBlock: 1n,
    contracts: { registry: addr(1), vault: addr(2), ledger: addr(3) }, roles, tables: config.tables.map((t, i) => ({ id: i + 1, config: t })),
    transactions: [],
  };
  writeFileSync(target.recordFile, recordText(record));
}, 60_000);

interface Seat {
  seat: number;
  owner: Address;
  stack: bigint;
  leaving?: boolean;
}
interface Hand {
  phase: number;
  lastProgress?: number;
}
interface Table {
  seats: Seat[];
  hand?: Hand | undefined;
}
interface World {
  tables: Record<number, Table>;
  now: number;
  balance: bigint;
  chainId?: number;
  pending?: number;
  sent: Call[];
  signers: number;
  waited: number;
}

const world = (tables: Record<number, Table>, over: Partial<World> = {}): World => ({ tables, now: NOW, balance: RICH, sent: [], signers: 0, waited: 0, ...over });
const tableOf = (w: World, id: number): Table => w.tables[id] ?? { seats: [] };
const handId = (table: number): bigint => BigInt(100 + table);

function chain(w: World): PublicClient {
  const reads: Record<string, (args: readonly unknown[]) => unknown> = {
    openHandOf: (a) => (tableOf(w, a[0] as number).hand === undefined ? 0n : handId(a[0] as number)),
    tableConfig: () => ({ actTimeout: 30, seedTimeout: 40, settleTimeout: 45 }),
    unsweptRake: () => 5n,
    unclaimedHandFees: () => 7n,
    seatOf: (a) => {
      const s = tableOf(w, a[0] as number).seats.find((x) => x.seat === a[1]);
      return s === undefined ? [zeroAddress, 0n, false] : [s.owner, s.stack, s.leaving ?? false];
    },
    lobbyBalance: () => 9n,
    handView: (a) => [tableOf(w, Number(a[0]) - 100).hand?.phase, 0, 0, 0n, 0],
    handMeta: (a) => [0, BigInt(tableOf(w, Number(a[0]) - 100).hand?.lastProgress ?? NOW), 0, 0, 0, 0, 0, []],
  };
  const fake = {
    getChainId: async () => w.chainId ?? ADIRI.chainId,
    getTransactionCount: async ({ blockTag }: { blockTag?: string }) => (blockTag === "pending" ? (w.pending ?? 0) : 0),
    getBalance: async () => w.balance,
    getBlock: async () => ({ baseFeePerGas: 7n, timestamp: BigInt(w.now) }),
    estimateMaxPriorityFeePerGas: async () => 1n,
    simulateContract: async () => ({}),
    readContract: async ({ functionName, args }: { functionName: string; args: readonly unknown[] }) => {
      const read = reads[functionName];
      if (read === undefined) throw new Error(`the fake chain has no ${functionName}`);
      return read(args);
    },
  };
  return fake as unknown as PublicClient;
}

/** The contract's part: a removed seat is empty, a voided hand is closed, a timed-out Betting hand waits for its board. */
function apply(w: World, call: Call): void {
  w.sent.push(call);
  if (call.functionName === "removeSeat") {
    const table = tableOf(w, call.args[0] as number);
    table.seats = table.seats.filter((s) => s.seat !== call.args[1]);
    return;
  }
  const table = tableOf(w, Number(call.args[0]) - 100);
  if (call.functionName === "voidHand") table.hand = undefined;
  if (call.functionName === "timeout") table.hand = { phase: 3, lastProgress: w.now };
}

const deps = (w: World): ClearSeatsDeps => ({
  client: chain(w),
  connect: async () => {
    w.signers += 1;
    return async (call) => apply(w, call);
  },
  wait: async (seconds) => {
    w.now += seconds;
    w.waited += seconds;
  },
});

async function run(w: World, over: Partial<ClearSeatsOptions> = {}): Promise<{ done: boolean; out: string }> {
  const lines: string[] = [];
  const done = await clearSeats({ ...options, ...over }, "--fork here", (line) => lines.push(line), deps(w));
  return { done, out: lines.join("\n") };
}

const ALICE = addr(0xa1);
const BOB = addr(0xb2);
const twoSeats = (): Record<number, Table> => ({ 1: { seats: [{ seat: 0, owner: ALICE, stack: 3n * 10n ** 16n }] }, 3: { seats: [{ seat: 1, owner: BOB, stack: 10n ** 16n }] } });
const calls = (w: World): string[] => w.sent.map((c) => `${c.functionName} ${c.args.join(" ")}`);

describe("launch:clear-seats, the dry run", () => {
  it("prints every table's seats with owner and stack, builds no signer and sends nothing", async () => {
    const w = world(twoSeats());
    const { done, out } = await run(w, { dryRun: true });
    expect(w.signers).toBe(0);
    expect(w.sent).toEqual([]);
    expect(done).toBe(true);
    expect(out).toContain(`seat 0 ${ALICE}: stack 0.03 test TEL`);
    expect(out).toContain(`seat 1 ${BOB}: stack 0.01 test TEL`);
    expect(out).toMatch(/Table 2: no hand open\n {2}every seat is empty/);
    expect(out).toContain("Dry run: nothing was sent.");
  });

  it.each<[number, string, number]>([
    [1, "voidHand", 42],
    [2, "voidHand", 47],
    [3, "voidHand", 47],
    [4, "timeout", 32],
    [5, "voidHand", 47],
  ])("prints a hand open in phase %i with the next step (%s) and its seconds", async (phase, step, seconds) => {
    const w = world({ 1: { seats: [{ seat: 0, owner: ALICE, stack: 1n, leaving: true }], hand: { phase } } });
    const { out } = await run(w, { dryRun: true });
    expect(out).toContain(`Table 1: hand 101 open in phase ${phase}; ${step} is permitted in about ${seconds} s`);
    expect(out).toContain("(marked leaving)");
    expect(w.signers).toBe(0);
  });

  it("says how much gas the relayer is short of", async () => {
    const { out } = await run(world(twoSeats(), { balance: 0n }), { dryRun: true });
    expect(out).toMatch(/test TEL is missing.*launch:fund-relayer/);
  });
});

describe("launch:clear-seats, sending", () => {
  it("frees every seat of every table with removeSeat only: no lobby balance, rake or fee is moved", async () => {
    const w = world(twoSeats());
    const { done, out } = await run(w);
    expect(calls(w)).toEqual(["removeSeat 1 0", "removeSeat 3 1"]);
    expect(w.sent.every((c) => c.to === addr(3) && (c.value ?? 0n) === 0n)).toBe(true);
    expect(done).toBe(true);
    expect(out).toContain("Table 1: every seat is empty");
  });

  it("times a Betting hand out, voids it after the settle timeout and then frees the seats", async () => {
    const w = world({ 1: { seats: [{ seat: 0, owner: ALICE, stack: 1n }], hand: { phase: 4 } } });
    const { done, out } = await run(w);
    expect(calls(w)).toEqual(["timeout 101", "voidHand 101", "removeSeat 1 0"]);
    expect(w.waited).toBe(32 + 47);
    expect(out).toContain("waiting: hand 101 in phase 4: the contract allows timeout in about 32 s");
    expect(done).toBe(true);
  });

  it("stops waiting at the limit, says what is left and still clears the other tables", async () => {
    const w = world({ 1: { seats: [{ seat: 0, owner: ALICE, stack: 1n }], hand: { phase: 3, lastProgress: NOW + 3600 } }, 2: { seats: [{ seat: 1, owner: BOB, stack: 1n }] } });
    const { done, out } = await run(w, { maxWaitMinutes: 1 });
    expect(done).toBe(false);
    expect(calls(w)).toEqual(["removeSeat 2 1"]);
    expect(w.waited).toBe(0);
    expect(out).toMatch(/Table 1: NOT cleared: hand 101 open.*\n.*seat 0/);
    expect(out).toContain("--max-wait-minutes 1");
  });

  it("refuses when the relayer cannot pay, naming the missing amount", async () => {
    const w = world(twoSeats(), { balance: 1n });
    await expect(run(w)).rejects.toThrow(/test TEL is missing.*launch:fund-relayer -- --amount [0-9.]+ --fork here/);
    expect(w.sent).toEqual([]);
  });

  it("refuses while a transaction of the relayer waits for a block", async () => {
    const w = world(twoSeats(), { pending: 1 });
    await expect(run(w)).rejects.toThrow(/wait for a block.*Nothing was sent/);
    expect(w.signers).toBe(0);
  });
});

describe("launch:clear-seats refuses before anything is sent", () => {
  it("a key folder whose relayer is not the record's", async () => {
    const w = world(twoSeats());
    await expect(run(w, { target: { ...target, keyDir: otherKeys } })).rejects.toThrow(/but the deployment's relayer is/);
    expect(w.signers).toBe(0);
  });

  it("an RPC of another chain", async () => {
    const w = world(twoSeats(), { chainId: 1 });
    await expect(run(w)).rejects.toThrow(/the RPC reports chain 1.*Nothing was sent/);
    expect(w.signers).toBe(0);
  });
});
