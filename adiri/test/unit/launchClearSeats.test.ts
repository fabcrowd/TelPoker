// launch:clear-seats against a fake chain: reads are answered from a small model, and the calls the command sends change it.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, zeroAddress, type Address, type PublicClient } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { callOf, clearSeats, senderOf, type ClearSeatsDeps } from "../../src/launch/clearSeats.js";
import type { ClearSeatsOptions } from "../../src/launch/clearSeatsPlan.js";
import { configHash, loadLaunchConfig } from "../../src/launch/config.js";
import { createLaunchKeys, type LaunchAddresses } from "../../src/launch/keys.js";
import { LAUNCH_CONFIG_FILE, type LaunchTarget } from "../../src/launch/paths.js";
import { recordText, type LaunchRecord } from "../../src/launch/record.js";
import { ADIRI } from "../../src/network.js";
import { Rig } from "../../src/rig.js";
import type { Signer } from "../../src/signer.js";
import type { Actor, Call } from "../../src/table/chain.js";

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
  /** The hand's id when it is not the table's usual one. */
  id?: bigint;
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
  /** The relayer's nonce counts; pending follows mined unless it is set. */
  mined?: number;
  pending?: number;
  /** How many of the next nonce counts a slow node answers one short. */
  stale?: number;
  /** Pauses taken before a nonce count was read again, in milliseconds. */
  pauses?: number[];
  /** Runs after each call the chain took: what somebody else does meanwhile. */
  after?: (w: World) => void;
  /** Tables whose calls revert after the node took them, and tables whose calls fail their simulation. */
  reverts?: number[];
  unsimulated?: number[];
  sent: Call[];
  signers: number;
  waited: number;
}

const world = (tables: Record<number, Table>, over: Partial<World> = {}): World => ({ tables, now: NOW, balance: RICH, sent: [], signers: 0, waited: 0, ...over });
const tableOf = (w: World, id: number): Table => w.tables[id] ?? { seats: [] };
const handId = (table: number): bigint => BigInt(100 + table);
const idOf = (w: World, table: number): bigint => (tableOf(w, table).hand === undefined ? 0n : (tableOf(w, table).hand?.id ?? handId(table)));
const tableOfHand = (w: World, id: unknown): number => Number(Object.keys(w.tables).find((t) => idOf(w, Number(t)) === id) ?? 0);

function chain(w: World): PublicClient {
  const reads: Record<string, (args: readonly unknown[]) => unknown> = {
    openHandOf: (a) => idOf(w, a[0] as number),
    tableConfig: () => ({ actTimeout: 30, seedTimeout: 40, settleTimeout: 45 }),
    unsweptRake: () => 5n,
    unclaimedHandFees: () => 7n,
    seatOf: (a) => {
      const s = tableOf(w, a[0] as number).seats.find((x) => x.seat === a[1]);
      return s === undefined ? [zeroAddress, 0n, false] : [s.owner, s.stack, s.leaving ?? false];
    },
    lobbyBalance: () => 9n,
    handView: (a) => [tableOf(w, tableOfHand(w, a[0])).hand?.phase, 0, 0, 0n, 0],
    handMeta: (a) => [0, BigInt(tableOf(w, tableOfHand(w, a[0])).hand?.lastProgress ?? NOW), 0, 0, 0, 0, 0, []],
  };
  const fake = {
    getChainId: async () => w.chainId ?? ADIRI.chainId,
    getTransactionCount: async ({ blockTag }: { blockTag?: string }) => {
      const count = blockTag === "pending" ? (w.pending ?? w.mined ?? 0) : (w.mined ?? 0);
      if (!w.stale) return count;
      w.stale -= 1;
      return count - 1;
    },
    getBalance: async () => w.balance,
    getBlock: async () => ({ baseFeePerGas: 7n, timestamp: BigInt(w.now) }),
    estimateMaxPriorityFeePerGas: async () => 1n,
    simulateContract: async ({ args }: { args: readonly unknown[] }) => {
      if (w.unsimulated?.includes(args[0] as number)) throw new Error("execution reverted: NotSeated");
      return {};
    },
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
  const table = tableOf(w, tableOfHand(w, call.args[0]));
  if (call.functionName === "voidHand") table.hand = undefined;
  if (call.functionName === "timeout") table.hand = { ...table.hand, phase: 3, lastProgress: w.now };
}

const deps = (w: World): ClearSeatsDeps => ({
  client: chain(w),
  connect: async () => {
    w.signers += 1;
    return async (call, accepted) => {
      accepted();
      w.mined = (w.mined ?? 0) + 1;
      if (call.functionName === "removeSeat" && w.reverts?.includes(call.args[0] as number)) {
        w.sent.push(call);
        throw new Error("removeSeat (removeSeat) reverted: 0xdead");
      }
      apply(w, call);
      w.after?.(w);
    };
  },
  wait: async (seconds) => {
    w.now += seconds;
    w.waited += seconds;
  },
  pause: async (ms) => void (w.pauses ??= []).push(ms),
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

describe("launch:clear-seats, what a hand's end does", () => {
  const ENDING = [
    "  Ending it: in Betting each seat to act in turn checks where a check is legal and otherwise folds, as a live table's timeout does.",
    "  The hand is then voided: every chip committed to the hand, and the hand fee if it was charged, returns to its seat. Nobody wins the pot.",
  ].join("\n");

  it.each([1, 4, 5])("the dry run says it for a hand open in phase %i", async (phase) => {
    const { out } = await run(world({ 1: { seats: [{ seat: 0, owner: ALICE, stack: 1n }], hand: { phase } } }), { dryRun: true });
    expect(out).toContain(ENDING);
  });

  it("the dry run does not say it when no hand is open", async () => {
    const { out } = await run(world(twoSeats()), { dryRun: true });
    expect(out).not.toContain("Ending it");
  });
});

describe("launch:clear-seats, another sender of the relayer key", () => {
  it("stops before the next send when the mined nonce moves by more than the run's own sends", async () => {
    const w = world(twoSeats(), { mined: 4 });
    w.after = (x) => void (x.mined = (x.mined ?? 0) + 1);
    await expect(run(w)).rejects.toThrow(/another sender uses the relayer key.*Nothing more is sent/);
    expect(calls(w)).toEqual(["removeSeat 1 0"]);
  });

  it("stops before the next send when a transaction appears that waits for a block", async () => {
    const w = world(twoSeats());
    w.after = (x) => void (x.pending = (x.mined ?? 0) + 1);
    await expect(run(w)).rejects.toThrow(/another sender uses the relayer key.*Nothing more is sent/);
    expect(calls(w)).toEqual(["removeSeat 1 0"]);
  });

  it("stops before the next send when a hand is opened that the first reading did not show", async () => {
    const w = world(twoSeats());
    // Once only, so that a run which missed it would still come to an end.
    w.after = (x) => {
      x.tables[2] = { seats: [], hand: { phase: 1, id: 999n } };
      x.after = () => undefined;
    };
    await expect(run(w)).rejects.toThrow(/hand 999 was opened at table 2 after this run began.*Nothing more is sent/);
    expect(calls(w)).toEqual(["removeSeat 1 0"]);
  });

  it("goes on when the hand was already open at the first reading", async () => {
    const w = world({ 1: { seats: [{ seat: 0, owner: ALICE, stack: 1n }], hand: { phase: 4, id: 999n } } });
    const { done } = await run(w);
    expect(calls(w)).toEqual(["timeout 999", "voidHand 999", "removeSeat 1 0"]);
    expect(done).toBe(true);
  });
});

describe("launch:clear-seats, a call that is refused", () => {
  it("gives a table up after six reverts in a row, counts them as its own sends and clears the others", async () => {
    const w = world(twoSeats(), { reverts: [1] });
    const { done, out } = await run(w);
    expect(calls(w)).toEqual([...Array<string>(6).fill("removeSeat 1 0"), "removeSeat 3 1"]);
    expect(out).toContain("refused (removeSeat): removeSeat (removeSeat) reverted: 0xdead");
    expect(out).toMatch(/Table 1: NOT cleared: no hand open; 6 refusals in a row\n {2}seat 0/);
    expect(out).toContain("Not everything is cleared");
    expect(done).toBe(false);
  });

  it("sends nothing for a call whose simulation is refused", async () => {
    const w = world(twoSeats(), { unsimulated: [1] });
    const { done, out } = await run(w);
    expect(calls(w)).toEqual(["removeSeat 3 1"]);
    expect(out).toContain("6 refusals in a row");
    expect(done).toBe(false);
  });

  it.each(["leave", "withdraw", "sweepRake", "claimFees"] as const)("never builds a %s call", (kind) => {
    const reader = { client: chain(world({})), deployment: { ledger: addr(3), vault: addr(2), table: 1 } } as unknown as Parameters<typeof callOf>[0];
    expect(() => callOf(reader, { kind, label: "x", amount: 1n }, 0n)).toThrow(`does not send a ${kind} step`);
  });
});

/** The command's own sender over a real Rig; only the node behind it is fake. */
async function actorWith(node: { send: () => Promise<`0x${string}`>; status?: "success" | "reverted"; receipt?: () => Promise<never> }): Promise<Actor> {
  const hash = `0x${"11".repeat(32)}` as const;
  const publicClient = {
    getTransactionCount: async () => 0,
    getBlock: async () => ({ baseFeePerGas: 7n }),
    estimateMaxPriorityFeePerGas: async () => 1n,
    getTransaction: async () => ({ hash, from: addr(0xf0), to: addr(3), nonce: 0 }),
  };
  const signer = {
    address: addr(0xf0),
    publicClient,
    guard: <T>(fn: () => Promise<T>) => fn(),
    send: node.send,
    waitForReceipt: node.receipt ?? (async () => ({ status: node.status ?? "success", gasUsed: 1n, effectiveGasPrice: 1n, blockNumber: 1n, transactionIndex: 0 })),
  } as unknown as Signer;
  const actor: Actor = { name: "relayer", signer, rig: new Rig(signer) };
  await actor.rig.refreshFees();
  return actor;
}

describe("launch:clear-seats, the relayer's sender", () => {
  const call: Call = { kind: "timeout", to: addr(3), abi: [{ type: "function", name: "timeout", stateMutability: "nonpayable", inputs: [{ name: "handId", type: "uint64" }], outputs: [] }], functionName: "timeout", args: [1n], gas: 100_000n };
  const HASH = `0x${"11".repeat(32)}` as const;

  it.each(["success", "reverted"] as const)("reports a transaction the node took (%s), and a revert does not stop the run", async (status) => {
    const actor = await actorWith({ send: async () => HASH, status });
    let taken = 0;
    const sending = senderOf(actor)(call, () => void (taken += 1));
    if (status === "success") await sending;
    else await expect(sending).rejects.toThrow(/reverted: 0x11/);
    expect(taken).toBe(1);
  });

  it("stops the whole run at the first failed send, with one message", async () => {
    let attempts = 0;
    const actor = await actorWith({
      send: async () => {
        attempts += 1;
        throw new Error("socket hang up");
      },
    });
    const w = world(twoSeats());
    const lines: string[] = [];
    const running = clearSeats(options, "--fork here", (line) => lines.push(line), { ...deps(w), connect: async () => senderOf(actor) });
    await expect(running).rejects.toThrow(/sends nothing more.*socket hang up.*Run the command again/);
    expect(attempts).toBe(1);
    expect(lines.join("\n")).not.toContain("refused");
  });

  it("counts a transaction whose receipt wait times out, and stops the run", async () => {
    let attempts = 0;
    const actor = await actorWith({
      send: async () => {
        attempts += 1;
        return HASH;
      },
      receipt: async () => {
        throw new Error("Timed out while waiting for transaction");
      },
    });
    let taken = 0;
    const sender = senderOf(actor);
    const w = world(twoSeats());
    const running = clearSeats(options, "--fork here", () => undefined, { ...deps(w), connect: async () => (sent, accepted) => sender(sent, () => void ((taken += 1), accepted())) });
    await expect(running).rejects.toThrow(/sends nothing more.*waiting for the receipt of 0x11.*Timed out.*Run the command again/);
    expect(attempts).toBe(1);
    expect(taken).toBe(1);
  });
});

describe("launch:clear-seats, a node that is slow to count", () => {
  /** After the first send only, the node answers `answers` counts one short. */
  const slow = (answers: number): World => {
    const w = world(twoSeats(), { mined: 4 });
    w.after = (x) => {
      x.stale = answers;
      x.after = () => undefined;
    };
    return w;
  };

  it("reads the count again until it catches up, and sends the next transaction", async () => {
    // Two readings of two counts each.
    const w = slow(4);
    const { done } = await run(w);
    expect(calls(w)).toEqual(["removeSeat 1 0", "removeSeat 3 1"]);
    expect(w.pauses).toEqual([1000, 1000]);
    expect(done).toBe(true);
  });

  it("stops, and says that running again continues, when the count never catches up", async () => {
    const w = slow(Number.POSITIVE_INFINITY);
    await expect(run(w)).rejects.toThrow(
      "the node has not yet counted this run's own transactions (4 are mined and 0 wait by its count; this run accounts for 5), after 5 more readings. Nothing more is sent. Run the command again to continue.",
    );
    expect(calls(w)).toEqual(["removeSeat 1 0"]);
    expect(w.pauses).toHaveLength(5);
  });

  it("does not read again when the count is above what the run accounts for", async () => {
    const w = world(twoSeats(), { mined: 4 });
    w.after = (x) => void (x.mined = (x.mined ?? 0) + 1);
    await expect(run(w)).rejects.toThrow(
      "another sender uses the relayer key (6 of its transactions are mined and 0 wait; this run accounts for 5 and 0), so a server is probably running. Nothing more is sent.",
    );
    expect(calls(w)).toEqual(["removeSeat 1 0"]);
    expect(w.pauses).toBeUndefined();
  });
});

describe("launch:clear-seats, two hands open at the first reading", () => {
  it("ends both and takes neither for another sender's", async () => {
    const w = world({ 1: { seats: [{ seat: 0, owner: ALICE, stack: 1n }], hand: { phase: 1 } }, 3: { seats: [{ seat: 1, owner: BOB, stack: 1n }], hand: { phase: 1 } } });
    const { done } = await run(w);
    expect(calls(w)).toEqual(["voidHand 101", "removeSeat 1 0", "voidHand 103", "removeSeat 3 1"]);
    expect(done).toBe(true);
  });
});
