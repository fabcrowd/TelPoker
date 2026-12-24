// The reader against a made-up node: finding the deployment, reading range by range, what a refusal and a timeout do, the
// pace of the receipt reads, and that no failure leaves a round.
import { handLedgerAbi, playerVaultAbi } from "@telcoinpoker/shared";
import { encodeAbiParameters, encodeEventTopics, type Abi, type AbiEvent, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startChainReader, type ChainReader } from "../../src/admin/chain/reader";
import { isRangeRefused, type ChainLog, type ChainSource } from "../../src/admin/chain/source";
import { readCursor } from "../../src/admin/chain/store";
import type { Db } from "../../src/db/types";
import { addr, freshDb } from "../helpers";

const VAULT = addr(5);
const LEDGER = addr(6);
const REGISTRY = addr(7);

function chainLog(abi: Abi, eventName: string, address: string, block: bigint, args: Record<string, unknown>, extra: Partial<ChainLog> = {}): ChainLog {
  const event = abi.find((e): e is AbiEvent => e.type === "event" && e.name === eventName) as AbiEvent;
  const topics = encodeEventTopics({ abi: [event], args: Object.fromEntries(event.inputs.filter((i) => i.indexed).map((i) => [i.name, args[i.name ?? ""]])) }) as Hex[];
  const rest = event.inputs.filter((i) => !i.indexed);
  return { address, topics, data: encodeAbiParameters(rest, rest.map((i) => args[i.name ?? ""])), blockNumber: block, logIndex: 0, transactionHash: `0x${block}-${extra.logIndex ?? 0}`, ...extra };
}
const vaultSet = (block: bigint): ChainLog => chainLog(playerVaultAbi as Abi, "TableVaultSet", VAULT, block, { tableVault: LEDGER });
const acted = (block: bigint, extra: Partial<ChainLog> = {}): ChainLog =>
  chainLog(handLedgerAbi as Abi, "Acted", LEDGER, block, { handId: 1n, seq: 0, seat: 1, action: 1, amount: 0n, moved: 0n, timedOut: false }, extra);

class FakeNode implements ChainSource {
  headBlock = 100n;
  chain: ChainLog[] = [vaultSet(50n)];
  ranges: [bigint, bigint, number][] = [];
  timeReads: bigint[] = [];
  receiptReads: string[] = [];
  /** Returns the error that a log read of this span gets, if any. */
  fail: (span: bigint, from: bigint) => Error | null = () => null;
  failHead: Error | null = null;
  failReceipt: Error | null = null;
  head = async (): Promise<bigint> => {
    if (this.failHead) throw this.failHead;
    return this.headBlock;
  };
  logs = async (addresses: readonly string[], from: bigint, to: bigint): Promise<ChainLog[]> => {
    this.ranges.push([from, to, addresses.length]);
    const error = this.fail(to - from + 1n, from);
    if (error) throw error;
    return this.chain.filter((l) => addresses.includes(l.address) && l.blockNumber >= from && l.blockNumber <= to);
  };
  blockTime = async (block: bigint): Promise<bigint> => (this.timeReads.push(block), 1_790_000_000n + block);
  receipt = async (hash: string) => {
    this.receiptReads.push(hash);
    if (this.failReceipt) throw this.failReceipt;
    return { gasUsed: 100n, gasPrice: 7n, from: addr(1) };
  };
  addresses = async () => ({ ledger: LEDGER, registry: REGISTRY });
}

const tooLarge = () => Object.assign(new Error("RPC request failed"), { details: "query exceeds max block range 1000", code: -32602 });
const timeout = () => Object.assign(new Error("The request took too long to respond."), { name: "TimeoutError", details: "The request timed out." });

let db: Db;
let node: FakeNode;
let sleeps: number[];
let lines: string[];
let readers: ChainReader[];
beforeEach(async () => {
  db = await freshDb();
  node = new FakeNode();
  sleeps = [];
  lines = [];
  readers = [];
});
afterEach(async () => {
  for (const r of readers) await r.stop();
  await db.close();
});
function start(over: { sleep?: (ms: number) => Promise<void>; now?: () => number } = {}): ChainReader {
  const reader = startChainReader({
    db, source: node, vault: VAULT, roundMs: 1_000_000, now: () => 1_790_000_500_000,
    log: (reason, msg) => void lines.push(`${msg}: ${reason}`),
    sleep: async (ms) => void sleeps.push(ms),
    ...over,
  });
  readers.push(reader);
  return reader;
}
const next = async (): Promise<bigint | undefined> => (await readCursor(db, VAULT))?.nextBlock;
const stored = async (): Promise<number> => (await db.query<{ n: number }>("select count(*)::int as n from admin_chain_logs"))[0]?.n ?? -1;

describe("the deployment block", () => {
  it("is where the vault's TableVaultSet is, found in ranges of 10,000 from block 0", async () => {
    node.headBlock = 25_100n;
    node.chain = [vaultSet(25_000n), acted(25_050n)];
    await start().round();
    expect(node.ranges.slice(0, 3)).toEqual([[0n, 9_999n, 1], [10_000n, 19_999n, 1], [20_000n, 25_100n, 1]]);
    expect(node.ranges[3]).toEqual([25_000n, 25_100n, 3]);
    expect(await readCursor(db, VAULT)).toMatchObject({ ledger: LEDGER, registry: REGISTRY, firstBlock: 25_000n, nextBlock: 25_101n, headBlock: 25_100n });
    expect(await stored()).toBe(2);
  });

  it("is looked for again next round when it is not there, and said so once", async () => {
    node.chain = [];
    const reader = start();
    await reader.round();
    await reader.round();
    expect(await readCursor(db, VAULT)).toBeNull();
    expect(lines).toHaveLength(1);
    node.headBlock = 200n;
    node.chain = [vaultSet(150n)];
    await reader.round();
    expect((await readCursor(db, VAULT))?.firstBlock).toBe(150n);
  });

  it("is asked for again when the vault still named no ledger beside its TableVaultSet", async () => {
    let asked = 0;
    node.addresses = async () => ({ ledger: asked++ === 0 ? `0x${"0".repeat(40)}` : LEDGER, registry: REGISTRY });
    const reader = start();
    await reader.round();
    expect(await readCursor(db, VAULT)).toBeNull();
    await reader.round();
    expect(await readCursor(db, VAULT)).toMatchObject({ ledger: LEDGER, firstBlock: 50n });
  });

  it("is looked for at the pace of the receipt reads", async () => {
    node.headBlock = 25_100n;
    node.chain = [];
    await start().round();
    expect(node.ranges).toHaveLength(3);
    expect(sleeps).toEqual([125, 125]);
  });

  it("is looked for in at most 100 ranges a round, going on in the next", async () => {
    node.headBlock = 1_500_000n;
    node.chain = [vaultSet(1_200_000n)];
    const reader = start();
    await reader.round();
    expect(node.ranges).toHaveLength(100);
    expect(await readCursor(db, VAULT)).toBeNull();
    expect(lines).toEqual([]);
    node.ranges = [];
    await reader.round();
    expect(node.ranges[0]).toEqual([1_000_000n, 1_009_999n, 1]);
    expect((await readCursor(db, VAULT))?.firstBlock).toBe(1_200_000n);
  });
});

describe("ranges", () => {
  it("advance to the head, and stop at 20 in a round", async () => {
    node.headBlock = 100_000n;
    const reader = start();
    node.chain = [vaultSet(0n)];
    await reader.round();
    expect(node.ranges.filter((r) => r[2] === 3)).toHaveLength(20);
    expect(await next()).toBe(40_000n);
    await reader.round();
    await reader.round();
    expect(await next()).toBe(100_001n);
    expect(node.ranges.at(-1)).toEqual([100_000n, 100_000n, 3]);
    // Nothing new: the cursor still says when the node was last asked.
    const before = node.ranges.length;
    await reader.round();
    expect(node.ranges).toHaveLength(before);
    expect(lines).toEqual([]);
  });

  it("say when the node was last asked, also with nothing new to read", async () => {
    let clock = 1_790_000_500_000;
    const reader = start({ now: () => clock });
    await reader.round();
    clock += 60_000;
    await reader.round();
    expect((await readCursor(db, VAULT))?.readAt).toEqual(new Date(clock));
  });

  it("are halved within the round when the node refuses one as too large", async () => {
    node.headBlock = 5_000n;
    node.chain = [vaultSet(0n)];
    node.fail = (span) => (span > 600n ? tooLarge() : null);
    await start().round();
    expect(await next()).toBe(5_001n);
    expect(node.ranges.filter((r) => r[2] === 3).slice(0, 3)).toEqual([[0n, 1_999n, 3], [0n, 999n, 3], [0n, 499n, 3]]);
    expect(lines).toEqual([]);
  });

  it("are not halved on a timeout: the round ends, the cursor stays, and the next one starts at 2,000", async () => {
    node.headBlock = 5_000n;
    node.chain = [vaultSet(0n)];
    node.fail = (_, from) => (from >= 2_000n ? timeout() : null);
    const reader = start();
    await reader.round();
    expect(await next()).toBe(2_000n);
    expect(node.ranges.filter((r) => r[2] === 3)).toEqual([[0n, 1_999n, 3], [2_000n, 3_999n, 3]]);
    expect(lines).toHaveLength(1);
    node.ranges = [];
    node.fail = () => null;
    await reader.round();
    expect(node.ranges[0]).toEqual([2_000n, 3_999n, 3]);
  });
});

describe("isRangeRefused", () => {
  const rpc = (details: string, code?: number, status?: number) => Object.assign(new Error("RPC request failed"), { details, code, status });
  it("knows a refusal by size from the node's words, its code or HTTP 413", () => {
    for (const e of [tooLarge(), rpc("query returned more than 10000 results", -32005), rpc("block range is too wide"), rpc("", undefined, 413), rpc("limit exceeded", -32005), Object.assign(new Error("outer"), { cause: rpc("response size is too large") })])
      expect([e.message, isRangeRefused(e)]).toEqual([e.message, true]);
  });
  it("never takes a timeout, a lost connection or a rate limit for one", () => {
    for (const e of [timeout(), new Error("fetch failed"), rpc("rate limit exceeded", -32005), rpc("Too Many Requests", undefined, 429), rpc("", undefined, 503), "text", null])
      expect([String(e), isRangeRefused(e)]).toEqual([String(e), false]);
    expect(isRangeRefused(Object.assign(new Error("block range"), { cause: timeout() }))).toBe(false);
  });
});

describe("times and receipts", () => {
  beforeEach(() => {
    node.chain = [vaultSet(1n)];
  });

  it("reads at most 200 calls a round at 8 a second, and a block's time once", async () => {
    // 150 transactions in one block and the deployment's: 2 time reads and 151 receipts, then the rest.
    node.chain.push(...Array.from({ length: 249 }, (_, i) => acted(2n, { logIndex: i, transactionHash: `0x${String(i).padStart(4, "0")}` })));
    const reader = start();
    await reader.round();
    expect(sleeps).toHaveLength(200);
    expect(new Set(sleeps)).toEqual(new Set([125]));
    expect(node.timeReads).toEqual([1n, 2n]);
    expect(node.receiptReads).toHaveLength(198);
    await reader.round();
    expect(node.timeReads).toEqual([1n, 2n]);
    expect(node.receiptReads).toHaveLength(250);
    expect(sleeps).toHaveLength(252);
  });

  it("does not read the time of a block whose logs carry it", async () => {
    node.chain = [vaultSet(1n)].map((l) => ({ ...l, blockTimestamp: 1_790_000_000n }));
    await start().round();
    expect(node.timeReads).toEqual([]);
    expect(node.receiptReads).toHaveLength(1);
  });
});

describe("failures and stopping", () => {
  it("lets no error out of a round, and logs one line", async () => {
    node.failHead = new Error("node down\nwith a second line");
    const reader = start();
    await expect(reader.round()).resolves.toBeUndefined();
    expect(lines).toEqual(["the chain reader's round failed: node down"]);
    node.failHead = null;
    node.failReceipt = timeout();
    await expect(reader.round()).resolves.toBeUndefined();
    expect(lines).toHaveLength(2);
    expect(await stored()).toBe(1);
  });

  it("runs one round at a time, and stop waits for it", async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const reader = start({ sleep: () => held });
    const first = reader.round();
    expect(reader.round()).toBe(first);
    await vi.waitFor(() => expect(node.ranges.length).toBeGreaterThan(1));
    let stopped = false;
    const stop = reader.stop().then(() => (stopped = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(stopped).toBe(false);
    release();
    await stop;
    const ranges = node.ranges.length;
    await reader.round();
    expect(node.ranges).toHaveLength(ranges);
  });
});
