import type { Hex } from "viem";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_GAS_LIMITS, MAX_PENDING, Relayer, type RelayerTransport, type TxFields, type TxReceipt } from "../../src/table/relayer";
import type { TxTiming } from "../../src/table/txTimings";
import { CallRevertedError, HaltedError } from "../../src/table/types";
import { redactKey, sanitizeError } from "../../src/table/viemTransport";

const TO = "0x00000000000000000000000000000000000000a1" as const;

class FakeTransport implements RelayerTransport {
  chain = 2017;
  baseFee: bigint | null = 7n;
  tip = 5_000n;
  sent: TxFields[] = [];
  gate: Promise<void> | null = null;
  receiptFor: (tx: TxFields) => Partial<TxReceipt> | Error = () => ({});

  chainId = async (): Promise<number> => this.chain;
  /** What each nonce read answers, in order; the last one repeats. */
  nonces: { latest: number; pending: number }[] = [{ latest: 42, pending: 42 }];
  nonceReads = 0;
  nonceState = async (): Promise<{ latest: number; pending: number }> =>
    this.nonces[Math.min(this.nonceReads++, this.nonces.length - 1)] as { latest: number; pending: number };
  feeData = async (): Promise<{ baseFee: bigint | null; tip: bigint }> => ({ baseFee: this.baseFee, tip: this.tip });
  /** Answers a sent transaction with an error. */
  refuse: (tx: TxFields) => Error | null = () => null;
  /** "sign n", "send n" and "answer n" (accepted or refused), by nonce, in the order they happened. */
  steps: string[] = [];
  readonly #signed = new Map<Hex, TxFields>();

  sign = async (tx: TxFields): Promise<Hex> => {
    const raw: Hex = `0x${tx.nonce.toString(16).padStart(64, "0")}`;
    this.#signed.set(raw, tx);
    this.steps.push(`sign ${tx.nonce}`);
    return raw;
  };
  /** The fake's raw transaction is also its hash. */
  send = async (raw: Hex): Promise<Hex> => {
    const tx = this.#signed.get(raw) as TxFields;
    this.sent.push(tx);
    this.steps.push(`send ${tx.nonce}`);
    await Promise.resolve();
    this.steps.push(`answer ${tx.nonce}`);
    const reason = this.refuse(tx);
    if (reason !== null) throw reason;
    return raw;
  };
  receipt = async (hash: Hex): Promise<TxReceipt> => {
    if (this.gate !== null) await this.gate;
    const tx = this.sent.find((t) => `0x${t.nonce.toString(16).padStart(64, "0")}` === hash) as TxFields;
    const custom = this.receiptFor(tx);
    if (custom instanceof Error) throw custom;
    return { status: "success", blockNumber: 1n, transactionHash: hash, gasUsed: 21_000n, effectiveGasPrice: 7n, logs: [], blockTimestamp: 1_800_000_000, seenAtMs: Date.now(), ...custom };
  };
}

const make = async (t: FakeTransport, extra: Partial<Parameters<typeof Relayer.create>[0]> = {}): Promise<Relayer> =>
  Relayer.create({ transport: t, expectedChainId: 2017, ...extra });

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

describe("Relayer", () => {
  it("refuses to start on the wrong chain ID", async () => {
    const t = new FakeTransport();
    t.chain = 1;
    await expect(make(t)).rejects.toThrow("expected 2017");
  });

  it("sends in submission order with the next nonces, explicit gas and capped fees", async () => {
    const t = new FakeTransport();
    const r = await make(t);
    await Promise.all([r.submit("openHand", TO, "0x01"), r.submit("postBlind", TO, "0x02"), r.submit("settle", TO, "0x03")]);
    expect(t.sent.map((s) => s.nonce)).toEqual([42, 43, 44]);
    expect(t.sent.map((s) => s.data)).toEqual(["0x01", "0x02", "0x03"]);
    expect(t.sent.map((s) => s.gas)).toEqual([DEFAULT_GAS_LIMITS.openHand, DEFAULT_GAS_LIMITS.postBlind, DEFAULT_GAS_LIMITS.settle]);
    expect(t.sent[0]).toMatchObject({ maxPriorityFeePerGas: 1_000n, maxFeePerGas: 7n * 2n + 1_000n });
  });

  it("keeps at most 15 transactions pending", async () => {
    const t = new FakeTransport();
    let open!: () => void;
    t.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const r = await make(t);
    const all = Array.from({ length: 20 }, () => r.submit("act", TO, "0x00"));
    await flush();
    expect(t.sent.length).toBe(MAX_PENDING);
    open();
    await Promise.all(all);
    expect(t.sent.map((s) => s.nonce)).toEqual(Array.from({ length: 20 }, (_, i) => 42 + i));
  });

  it("fails a reverted player-signed buy-in or leave alone: the nonce line goes on and the next call is sent", async () => {
    const t = new FakeTransport();
    const r = await make(t);
    t.receiptFor = (tx) => (tx.nonce === 42 || tx.nonce === 43 ? { status: "reverted" } : {});
    const buyIn = r.submit("buyIn", TO, "0x01");
    const leave = r.submit("requestLeave", TO, "0x02");
    const next = r.submit("openHand", TO, "0x03");
    await expect(buyIn).rejects.toBeInstanceOf(CallRevertedError);
    await expect(leave).rejects.toBeInstanceOf(CallRevertedError);
    await expect(next).resolves.toMatchObject({ status: "success" });
    expect(r.halted).toBeNull();
    expect(t.sent.map((s) => s.nonce)).toEqual([42, 43, 44]);
    expect(r.pending).toBe(0);
  });

  it("fails a reverted removeSeat alone too: the table re-reads the seat and decides", async () => {
    const t = new FakeTransport();
    const r = await make(t);
    t.receiptFor = (tx) => (tx.nonce === 42 ? { status: "reverted" } : {});
    const removal = r.submit("removeSeat", TO, "0x01");
    const next = r.submit("openHand", TO, "0x02");
    await expect(removal).rejects.toBeInstanceOf(CallRevertedError);
    await expect(next).resolves.toMatchObject({ status: "success" });
    expect(r.halted).toBeNull();
  });

  it("halts on a reverted buy-in that paid no fee: a zero fee always halts", async () => {
    const t = new FakeTransport();
    const r = await make(t);
    t.receiptFor = () => ({ status: "reverted", effectiveGasPrice: 0n });
    await expect(r.submit("buyIn", TO, "0x01")).rejects.toBeInstanceOf(HaltedError);
    expect(r.halted).toContain("paid no fee");
  });

  it("fails a reverted openHand alone: a player's own leave can land before it", async () => {
    const t = new FakeTransport();
    const r = await make(t);
    t.receiptFor = (tx) => (tx.nonce === 42 ? { status: "reverted" } : {});
    const open = r.submit("openHand", TO, "0x01");
    const next = r.submit("openHand", TO, "0x02");
    await expect(open).rejects.toBeInstanceOf(CallRevertedError);
    await expect(next).resolves.toMatchObject({ status: "success" });
    expect(r.halted).toBeNull();
    expect(r.pending).toBe(0);
  });

  it("still halts when a hand-flow call reverts", async () => {
    const t = new FakeTransport();
    const r = await make(t);
    t.receiptFor = () => ({ status: "reverted" });
    await expect(r.submit("startHand", TO, "0x01")).rejects.toBeInstanceOf(HaltedError);
    expect(r.halted).toContain("startHand reverted");
  });

  it("does not halt on a reverted timeout or voidHand: it reports the block, the caller decides", async () => {
    const t = new FakeTransport();
    const r = await make(t);
    t.receiptFor = (tx) => (tx.nonce === 42 || tx.nonce === 43 ? { status: "reverted", blockNumber: 9n } : {});
    const timeout = r.submit("timeout", TO, "0x01");
    const voidHand = r.submit("voidHand", TO, "0x02");
    const next = r.submit("act", TO, "0x03");
    await expect(timeout).rejects.toMatchObject({ name: "TimeGatedRevertError", kind: "timeout", blockNumber: 9n });
    await expect(voidHand).rejects.toMatchObject({ name: "TimeGatedRevertError", kind: "voidHand" });
    await expect(next).resolves.toMatchObject({ status: "success" });
    expect(r.halted).toBeNull();
    expect(r.pending).toBe(0);
  });

  it("halts on a revert, rejects every later call and sends nothing more", async () => {
    const t = new FakeTransport();
    const reasons: string[] = [];
    const r = await make(t, { onHalt: (reason) => reasons.push(reason) });
    t.receiptFor = (tx) => (tx.nonce === 43 ? { status: "reverted" } : {});
    const a = r.submit("act", TO, "0x01");
    const b = r.submit("act", TO, "0x02");
    const c = r.submit("act", TO, "0x03");
    await a;
    await expect(b).rejects.toBeInstanceOf(HaltedError);
    await expect(c).rejects.toBeInstanceOf(HaltedError);
    await expect(r.submit("act", TO, "0x04")).rejects.toBeInstanceOf(HaltedError);
    expect(r.halted).toContain("reverted");
    expect(reasons).toHaveLength(1);
    expect(t.sent.length).toBeLessThanOrEqual(3);
  });

  it("halts when the fee would pass the ceiling", async () => {
    const t = new FakeTransport();
    t.baseFee = 600_000_000n;
    const r = await make(t);
    await expect(r.submit("act", TO, "0x01")).rejects.toBeInstanceOf(HaltedError);
    expect(r.halted).toContain("fee ceiling");
    expect(t.sent).toHaveLength(0);
  });

  it("halts on a receipt that paid no fee and on a receipt timeout", async () => {
    const free = new FakeTransport();
    free.receiptFor = () => ({ effectiveGasPrice: 0n });
    const a = await make(free);
    await expect(a.submit("act", TO, "0x01")).rejects.toBeInstanceOf(HaltedError);
    expect(a.halted).toContain("paid no fee");

    const slow = new FakeTransport();
    slow.receiptFor = () => new Error("Timed out while waiting for transaction");
    const b = await make(slow);
    await expect(b.submit("act", TO, "0x01")).rejects.toBeInstanceOf(HaltedError);
    expect(b.halted).toContain("receipt failed");
  });

  it("halts on a failed send and keeps hex calldata out of the reason", async () => {
    const t = new FakeTransport();
    const seed = `0x${"ab".repeat(32)}`;
    t.refuse = () => new Error(`execution reverted\nRequest Arguments: data: ${seed}`);
    const r = await make(t);
    await expect(r.submit("settle", TO, "0x01")).rejects.toBeInstanceOf(HaltedError);
    expect(r.halted).toContain("could not be sent");
    expect(r.halted).not.toContain("abab");
  });
});

const START = [
  { kind: "startHand", to: TO, data: "0x01", handId: 9n },
  { kind: "postBlind", to: TO, data: "0x02", handId: 9n },
  { kind: "postBlind", to: TO, data: "0x03", handId: 9n },
  { kind: "dealStreet", to: TO, data: "0x04", handId: 9n },
] as const;

describe("a burst", () => {
  it("is signed up front, sent one by one with consecutive nonces before any receipt, and resolves with every receipt in order", async () => {
    const t = new FakeTransport();
    let open!: () => void;
    t.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const r = await make(t);
    let done = false;
    const burst = r.submitBurst(START).then((receipts) => {
      done = true;
      return receipts;
    });
    await flush();
    expect(t.steps).toEqual([
      "sign 42", "sign 43", "sign 44", "sign 45",
      "send 42", "answer 42", "send 43", "answer 43", "send 44", "answer 44", "send 45", "answer 45",
    ]);
    expect(t.sent.map((s) => [s.nonce, s.data])).toEqual([[42, "0x01"], [43, "0x02"], [44, "0x03"], [45, "0x04"]]);
    expect(done).toBe(false);
    open();
    expect((await burst).map((x) => Number(x.transactionHash))).toEqual([42, 43, 44, 45]);
    expect(r.pending).toBe(0);
  });

  it("halts when its 2nd of 4 sends is refused: the 3rd and 4th are never sent, so no nonce gap is left behind", async () => {
    const t = new FakeTransport();
    const r = await make(t);
    t.refuse = (tx) => (tx.nonce === 43 ? new Error("pool is full") : null);
    const burst = r.submitBurst(START);
    const next = r.submit("act", TO, "0x05");
    await expect(burst).rejects.toBeInstanceOf(HaltedError);
    await expect(next).rejects.toBeInstanceOf(HaltedError);
    expect(r.halted).toContain("postBlind could not be sent: pool is full");
    await flush();
    expect(t.sent.map((s) => s.nonce)).toEqual([42, 43]);
  });

  it("halts when a transaction in the middle reverts", async () => {
    const t = new FakeTransport();
    const r = await make(t);
    t.receiptFor = (tx) => (tx.nonce === 44 ? { status: "reverted" } : {});
    await expect(r.submitBurst(START)).rejects.toBeInstanceOf(HaltedError);
    expect(r.halted).toContain("postBlind reverted");
    await expect(r.submit("act", TO, "0x05")).rejects.toBeInstanceOf(HaltedError);
    expect(t.sent).toHaveLength(4);
  });

  it("waits until all of it fits under the pending limit", async () => {
    const t = new FakeTransport();
    let open!: () => void;
    t.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const r = await make(t);
    const before = Array.from({ length: 13 }, () => r.submit("buyIn", TO, "0x00"));
    const burst = r.submitBurst(START);
    await flush();
    expect(t.sent).toHaveLength(13);
    open();
    await Promise.all([...before, burst]);
    expect(t.sent.map((s) => s.nonce)).toEqual(Array.from({ length: 17 }, (_, i) => 42 + i));
  });
});

describe("transactions of an earlier process", () => {
  it("are waited for before the first new nonce is used", async () => {
    const t = new FakeTransport();
    t.nonces = [{ latest: 40, pending: 42 }, { latest: 41, pending: 42 }, { latest: 42, pending: 42 }];
    const r = await make(t);
    expect(t.nonceReads).toBe(3);
    await r.submit("act", TO, "0x01");
    expect(t.sent.map((s) => s.nonce)).toEqual([42]);
  });

  it("stop the start with a clear reason when they never land within the receipt timeout", async () => {
    const t = new FakeTransport();
    t.nonces = [{ latest: 40, pending: 42 }];
    const reasons: string[] = [];
    await expect(make(t, { receiptTimeoutMs: 300, onHalt: (reason) => reasons.push(reason) })).rejects.toBeInstanceOf(HaltedError);
    expect(reasons).toEqual([expect.stringContaining("2 transactions of an earlier process are still pending")]);
    expect(t.sent).toHaveLength(0);
  });

  it("are still waited for when a nonce read fails meanwhile", async () => {
    const t = new FakeTransport();
    let reads = 0;
    t.nonceState = async () => {
      reads += 1;
      if (reads === 2) throw new Error("429 Too Many Requests");
      return reads === 1 ? { latest: 41, pending: 42 } : { latest: 42, pending: 42 };
    };
    const r = await make(t);
    expect(reads).toBe(3);
    expect(r.halted).toBeNull();
  });
});

describe("settle", () => {
  it("is never sent behind an unconfirmed transaction: it reveals the seed", async () => {
    const t = new FakeTransport();
    let open!: () => void;
    t.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const r = await make(t);
    const leave = r.submit("requestLeave", TO, "0x01");
    const settle = r.submit("settle", TO, "0x02");
    await flush();
    expect(t.sent.map((s) => s.data)).toEqual(["0x01"]);
    open();
    await Promise.all([leave, settle]);
    expect(t.sent.map((s) => s.data)).toEqual(["0x01", "0x02"]);
  });
});

describe("the fee reading", () => {
  it("is refreshed in the background: a send goes out while a refresh hangs, with the last known fee", async () => {
    vi.useFakeTimers();
    try {
      const t = new FakeTransport();
      const r = await make(t);
      let reads = 0;
      t.feeData = () => {
        reads += 1;
        return new Promise(() => undefined);
      };
      await vi.advanceTimersByTimeAsync(10_000);
      expect(reads).toBe(1);
      await r.submit("act", TO, "0x01");
      expect(t.sent[0]?.maxFeePerGas).toBe(7n * 2n + 1_000n);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the ceiling: a background reading above it halts the next send", async () => {
    vi.useFakeTimers();
    try {
      const t = new FakeTransport();
      const r = await make(t);
      t.baseFee = 600_000_000n;
      await vi.advanceTimersByTimeAsync(5_100);
      await expect(r.submit("act", TO, "0x01")).rejects.toBeInstanceOf(HaltedError);
      expect(r.halted).toContain("fee ceiling");
      expect(t.sent).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is never older than 30 s: after that a send waits for a fresh one, and halts when there is none", async () => {
    vi.useFakeTimers();
    try {
      const t = new FakeTransport();
      const r = await make(t);
      t.feeData = () => Promise.reject(new Error("rpc down"));
      await vi.advanceTimersByTimeAsync(20_000);
      await r.submit("act", TO, "0x01");
      await vi.advanceTimersByTimeAsync(20_000);
      await expect(r.submit("act", TO, "0x02")).rejects.toBeInstanceOf(HaltedError);
      expect(t.sent).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the timing record", () => {
  it("has the function, hand, send and sight times and the block of every transaction, and no calldata", async () => {
    const t = new FakeTransport();
    const seen: TxTiming[] = [];
    let clock = 1_000;
    const r = await make(t, { onReceipt: (x) => seen.push(x), now: () => clock });
    t.receiptFor = () => ({ seenAtMs: 3_200, blockNumber: 77n, blockTimestamp: 1_800_000_009 });
    await r.submit("act", TO, "0xabcdef", 9n);
    clock = 2_000;
    await r.submit("sweepRake", TO, "0x02");
    expect(seen).toEqual([
      { kind: "act", handId: 9n, sentAtMs: 1_000, seenAtMs: 3_200, blockNumber: 77n, blockTimestamp: 1_800_000_009 },
      { kind: "sweepRake", handId: null, sentAtMs: 2_000, seenAtMs: 3_200, blockNumber: 77n, blockTimestamp: 1_800_000_009 },
    ]);
  });
});

describe("key redaction", () => {
  const key = `0x${"1f".repeat(32)}` as Hex;
  it("removes the key in any form from an error", () => {
    const error = sanitizeError(new Error(`bad ${key} and ${key.slice(2).toUpperCase()}`), key);
    expect(error.message).not.toContain("1f1f1f");
    expect(error.message).not.toContain("1F1F1F");
    expect(redactKey(key, key)).toBe("[key]");
  });
});
