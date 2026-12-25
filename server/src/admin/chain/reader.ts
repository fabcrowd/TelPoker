// The loop that brings the room's events and their receipts from the chain into the dashboard's tables (PLAN 3.13). It
// runs inside the dashboard process, holds no key and only reads the chain.
import type { Db } from "../../db/types";
import { decodeLog, type ContractName } from "./decode";
import { isRangeRefused, type ChainLog, type ChainSource } from "./source";
import { ensureSchema, pendingTxs, readCursor, setBlockTime, setReceipt, writeRange, type Cursor, type StoredLog } from "./store";

const ROUND_MS = 30_000;
/** Ranges in which the deployment is looked for, and ranges in which it is then read. */
const SEARCH_SPAN = 10_000n;
const READ_SPAN = 2_000n;
const RANGES_PER_ROUND = 20;
const SEARCH_RANGES_PER_ROUND = 100;
/** The RPC is shared with the tables, and its limit is not known. */
const FILL_CALLS_PER_SECOND = 8;
const FILL_CALLS_PER_ROUND = 200;
const NO_ADDRESS = `0x${"0".repeat(40)}`;

export interface ChainReaderDeps {
  /** A connection that may write. */
  db: Db;
  source: ChainSource;
  /** The PlayerVault's address: the one thing the reader has to be told. */
  vault: string;
  log: (reason: string, msg: string) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  roundMs?: number;
}

export interface ChainReader {
  /** Waits for a running round; no round starts after it. */
  stop(): Promise<void>;
  /** One round, or the one already running. Never rejects. */
  round(): Promise<void>;
}

const minOf = (a: bigint, b: bigint): bigint => (a < b ? a : b);

export function startChainReader({ db, source, vault: address, log, now = Date.now, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), roundMs = ROUND_MS }: ChainReaderDeps): ChainReader {
  const vault = address.toLowerCase();
  let running: Promise<void> | null = null;
  let stopped = false;
  let searchFrom = 0n;
  let saidNotFound = false;

  /** The logs of the next range from `from`, as large as the node accepts, up to `span` blocks. */
  async function read(addresses: readonly string[], from: bigint, head: bigint, span: bigint): Promise<{ logs: ChainLog[]; to: bigint; span: bigint }> {
    for (;;) {
      const to = minOf(from + span - 1n, head);
      try {
        return { logs: await source.logs(addresses, from, to), to, span };
      } catch (error) {
        if (span <= 1n || !isRangeRefused(error)) throw error;
        span /= 2n;
      }
    }
  }

  /** Finds the deployment and stores a cursor at its block. Null when the head is reached without one. */
  async function find(): Promise<Cursor | null> {
    const { ledger, registry } = await source.addresses(vault);
    const head = await source.head();
    let span = SEARCH_SPAN;
    for (let ranges = 0; ranges < SEARCH_RANGES_PER_ROUND && searchFrom <= head && !stopped; ranges++) {
      if (ranges > 0) await sleep(1000 / FILL_CALLS_PER_SECOND);
      const got = await read([vault], searchFrom, head, span);
      span = got.span;
      const set = got.logs.find((l) => decodeLog("vault", l)?.event === "TableVaultSet");
      if (set !== undefined) {
        // The addresses were read before the vault had its ledger: stay on this range, so the next round asks again.
        if (ledger === NO_ADDRESS) return null;
        const cursor = { vault, ledger, registry, firstBlock: set.blockNumber, nextBlock: set.blockNumber, headBlock: head, readAt: new Date(now()) };
        await writeRange(db, cursor, []);
        return cursor;
      }
      searchFrom = got.to + 1n;
    }
    if (searchFrom > head && !stopped && !saidNotFound) {
      saidNotFound = true;
      log(`no TableVaultSet event of ${vault} up to block ${head}`, "the chain reader found no deployment yet");
    }
    return null;
  }

  async function index(cursor: Cursor): Promise<void> {
    const contracts = new Map<string, ContractName>([[vault, "vault"], [cursor.ledger, "ledger"], [cursor.registry, "registry"]]);
    const head = await source.head();
    let next = cursor.nextBlock;
    let span = READ_SPAN;
    let ranges = 0;
    for (; ranges < RANGES_PER_ROUND && next <= head && !stopped; ranges++) {
      const got = await read([...contracts.keys()], next, head, span);
      span = got.span;
      const rows: StoredLog[] = got.logs.flatMap((l) => {
        const contract = contracts.get(l.address.toLowerCase());
        const row = contract === undefined ? null : decodeLog(contract, l);
        if (row === null) return [];
        const blockTime = l.blockTimestamp === undefined ? null : new Date(Number(l.blockTimestamp) * 1000);
        return [{ ...row, blockNumber: l.blockNumber, logIndex: l.logIndex, txHash: l.transactionHash, blockTime }];
      });
      next = got.to + 1n;
      await writeRange(db, { ...cursor, nextBlock: next, headBlock: head, readAt: new Date(now()) }, rows);
    }
    // Nothing new: the page must still see that the node answered.
    if (ranges === 0) await writeRange(db, { ...cursor, headBlock: head, readAt: new Date(now()) }, []);
  }

  /** Block times and receipts of the oldest transactions that lack them. */
  async function fill(): Promise<void> {
    const pending = await pendingTxs(db, vault, FILL_CALLS_PER_ROUND);
    const timedBlocks = new Set<bigint>();
    let calls = 0;
    const paced = async (): Promise<boolean> => {
      if (stopped || calls >= FILL_CALLS_PER_ROUND) return false;
      calls++;
      await sleep(1000 / FILL_CALLS_PER_SECOND);
      return true;
    };
    for (const { txHash, blockNumber, timed, sent } of pending) {
      if (!timed && !timedBlocks.has(blockNumber)) {
        if (!(await paced())) return;
        await setBlockTime(db, vault, blockNumber, new Date(Number(await source.blockTime(blockNumber)) * 1000));
        timedBlocks.add(blockNumber);
      }
      if (!sent) {
        if (!(await paced())) return;
        await setReceipt(db, vault, txHash, await source.receipt(txHash));
      }
    }
  }

  async function once(): Promise<void> {
    await ensureSchema(db);
    const cursor = (await readCursor(db, vault)) ?? (await find());
    if (cursor === null) return;
    await index(cursor);
    await fill();
  }

  /** The first line only: viem's messages go on with the request and the RPC address. */
  const reason = (error: unknown): string => {
    const { shortMessage, message } = (error ?? {}) as { shortMessage?: string; message?: string };
    return (shortMessage ?? message ?? String(error)).split("\n")[0] ?? "";
  };

  const round = (): Promise<void> => {
    if (stopped) return running ?? Promise.resolve();
    running ??= once()
      .catch((error: unknown) => log(reason(error), "the chain reader's round failed"))
      .finally(() => {
        running = null;
      });
    return running;
  };
  const timer = setInterval(() => void round(), roundMs);

  return {
    round,
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      await running;
    },
  };
}
