// One hot key, one nonce line. Sends in submission order with explicit gas limits (no estimateGas for queued calls),
// at most MAX_PENDING transactions in flight, EIP-1559 fees under a ceiling, and a long receipt wait (real Adiri
// blocks can be minutes apart). A failed send, timeout or zero-fee receipt halts it for good, and so does a revert of any call
// but a player-signed buy-in or leave, a removeSeat or an openHand, which fails that one request (the nonce is spent, the line goes on).
import type { Address, Hex } from "viem";
import { pollReceipt } from "./receiptPoll";
import type { TxTiming } from "./txTimings";
import { CallRevertedError, HaltedError, safeReason } from "./types";

/** reth's default per-sender pool limit is 16; stay below it, as the adiri rig does. */
export const MAX_PENDING = 15;
export const DEFAULT_FEE_CEILING_WEI = 1_000_000_000n;
export const DEFAULT_RECEIPT_TIMEOUT_MS = 600_000;
/** Same tip cap and base-fee headroom as the adiri rig (adiri/src/funded.ts). */
export const MAX_TIP_WEI = 1_000n;
const BASE_FEE_HEADROOM = 2n;
const FEE_REFRESH_MS = 5_000;
/** A reading this old means the background refreshes fail: the next send reads the fees itself. */
const FEE_MAX_AGE_MS = 30_000;
/** How often the start looks again while transactions of an earlier process are pending. */
const NONCE_POLL_MS = 250;

export type CallKind =
  | "openHand"
  | "startHand"
  | "postBlind"
  | "dealStreet"
  | "act"
  | "timeout"
  | "settle"
  | "voidHand"
  | "buyIn"
  | "requestLeave"
  | "sweepRake"
  | "claimHandFees"
  | "removeSeat"
  | "setBlindLevel";

/** Calls the chain refuses until its clock passes a deadline. A revert of one is not a halt by itself: see TimeGatedRevertError. */
const TIME_GATED: ReadonlySet<CallKind> = new Set<CallKind>(["timeout", "voidHand"]);

/** A time-gated call was included and reverted. The caller decides whether it was merely too early. */
export class TimeGatedRevertError extends Error {
  constructor(
    readonly kind: CallKind,
    readonly blockNumber: bigint,
    readonly transactionHash: Hex,
  ) {
    super(`${kind} reverted (${transactionHash})`);
    this.name = "TimeGatedRevertError";
  }
}

/** About twice the 9-seat figures of contracts/test/Gas.t.sol, which covers first-time storage writes. */
export const DEFAULT_GAS_LIMITS: Readonly<Record<CallKind, bigint>> = {
  openHand: 1_000_000n,
  startHand: 800_000n,
  postBlind: 200_000n,
  dealStreet: 400_000n,
  act: 500_000n,
  timeout: 500_000n,
  settle: 1_500_000n,
  voidHand: 800_000n,
  buyIn: 400_000n,
  requestLeave: 500_000n,
  sweepRake: 150_000n,
  claimHandFees: 150_000n,
  removeSeat: 400_000n,
  setBlindLevel: 150_000n,
};

export interface TxFields {
  to: Address;
  data: Hex;
  gas: bigint;
  nonce: number;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

export interface RelayerCall {
  kind: CallKind;
  to: Address;
  data: Hex;
  /** The hand the call belongs to, for the timing record; null outside a hand. */
  handId: bigint | null;
}

export interface TxReceipt {
  status: "success" | "reverted";
  blockNumber: bigint;
  /** Unix seconds; null when the block could not be read. */
  blockTimestamp: number | null;
  /** The server's clock when the receipt was first seen. */
  seenAtMs: number;
  transactionHash: Hex;
  gasUsed: bigint;
  effectiveGasPrice: bigint;
  logs: readonly { address: Address; data: Hex; topics: readonly Hex[] }[];
}

export interface RelayerTransport {
  chainId(): Promise<number>;
  /** The key's next nonce: `latest` counts included transactions only, `pending` those waiting in the node's pool too. */
  nonceState(): Promise<{ latest: number; pending: number }>;
  feeData(): Promise<{ baseFee: bigint | null; tip: bigint }>;
  /** The raw transaction, signed for the configured chain only. The transport holds the key and must never put it in an error. */
  sign(tx: TxFields): Promise<Hex>;
  /** Sends a raw transaction once. Resolves with its hash when the node accepts it, rejects when the node refuses it. */
  send(raw: Hex): Promise<Hex>;
  /** Polls until the receipt is there. Only the timeout rejects: an RPC error while polling says nothing about the transaction. */
  receipt(hash: Hex, timeoutMs: number): Promise<TxReceipt>;
}

export interface RelayerOptions {
  transport: RelayerTransport;
  expectedChainId: number;
  feeCeilingWei?: bigint;
  receiptTimeoutMs?: number;
  gasLimits?: Partial<Record<CallKind, bigint>>;
  now?: () => number;
  onHalt?: (reason: string) => void;
  /** Told about every transaction whose receipt was seen, reverted ones included. */
  onReceipt?: (timing: TxTiming) => void;
}

interface SentTx {
  hash: Hex;
  sentAtMs: number;
}

interface FeeReading {
  at: number;
  baseFee: bigint | null;
  tip: bigint;
}

export class Relayer {
  #halted: string | null = null;
  #nextNonce: number;
  #inFlight = 0;
  #slotWaiters: (() => void)[] = [];
  #sendTail: Promise<unknown> = Promise.resolve();
  #receiptTail: Promise<unknown> = Promise.resolve();
  #fees: FeeReading | null = null;
  #feeRead: Promise<FeeReading> | null = null;
  readonly #feeTimer: ReturnType<typeof setInterval>;
  readonly #o: Required<Omit<RelayerOptions, "gasLimits" | "onHalt" | "onReceipt">> & Pick<RelayerOptions, "onHalt" | "onReceipt"> & {
    gas: Record<CallKind, bigint>;
  };

  private constructor(options: RelayerOptions, nonce: number) {
    this.#nextNonce = nonce;
    this.#o = {
      transport: options.transport,
      expectedChainId: options.expectedChainId,
      feeCeilingWei: options.feeCeilingWei ?? DEFAULT_FEE_CEILING_WEI,
      receiptTimeoutMs: options.receiptTimeoutMs ?? DEFAULT_RECEIPT_TIMEOUT_MS,
      now: options.now ?? Date.now,
      onHalt: options.onHalt,
      onReceipt: options.onReceipt,
      gas: { ...DEFAULT_GAS_LIMITS, ...options.gasLimits },
    };
    // A failed refresh keeps the last reading until FEE_MAX_AGE_MS; the timer never keeps the process alive.
    this.#feeTimer = setInterval(() => void this.#refreshFees().catch(() => undefined), FEE_REFRESH_MS);
    this.#feeTimer.unref();
  }

  /**
   * Refuses to start unless eth_chainId equals the configured network's chain ID, and while transactions an earlier
   * process sent with this key are pending: they could still change the table, so they must land before anything is read
   * or sent. Rejects with HaltedError when they do not land within the receipt timeout.
   */
  static async create(options: RelayerOptions): Promise<Relayer> {
    const chainId = await options.transport.chainId();
    if (chainId !== options.expectedChainId) {
      throw new Error(`Refusing to start the relayer: the RPC reports chain ${chainId}, expected ${options.expectedChainId}`);
    }
    const first = await options.transport.nonceState();
    const relayer = new Relayer(options, first.pending);
    if (first.latest < first.pending) await relayer.#waitForEarlier(first);
    // The first send reads the fees itself if this fails.
    await relayer.#refreshFees().catch(() => undefined);
    return relayer;
  }

  async #waitForEarlier(first: { latest: number; pending: number }): Promise<void> {
    let seen = first;
    const read = async (): Promise<number | null> => {
      seen = await this.#o.transport.nonceState();
      return seen.latest < seen.pending ? null : seen.pending;
    };
    try {
      this.#nextNonce = await pollReceipt({ read, pollMs: NONCE_POLL_MS, timeoutMs: this.#o.receiptTimeoutMs });
    } catch {
      this.#fail(`${seen.pending - seen.latest} transactions of an earlier process are still pending after ${this.#o.receiptTimeoutMs} ms (next nonce ${seen.latest} on the chain, ${seen.pending} with the pool)`);
    }
  }

  get halted(): string | null {
    return this.#halted;
  }

  get pending(): number {
    return this.#inFlight;
  }

  halt(reason: string): void {
    if (this.#halted !== null) return;
    this.#halted = reason;
    clearInterval(this.#feeTimer);
    this.#o.onHalt?.(reason);
    for (const wake of this.#slotWaiters.splice(0)) wake();
  }

  /**
   * Queues one transaction behind every earlier one and resolves with its receipt. The order of calls to submit is
   * the order of nonces. Rejects with HaltedError once the relayer is halted, including for this call's own failure.
   */
  submit(kind: CallKind, to: Address, data: Hex, handId: bigint | null = null): Promise<TxReceipt> {
    return this.submitBurst([{ kind, to, data, handId }]).then(([receipt]) => receipt as TxReceipt);
  }

  /**
   * Like submit, for the relayer's own calls that need nothing from each other's results: consecutive nonces, sent
   * back to back without waiting for receipts, and resolved once every receipt is in, in order. A refused send or a
   * revert of any of them halts.
   */
  submitBurst(calls: readonly RelayerCall[]): Promise<TxReceipt[]> {
    if (this.#halted !== null) return Promise.reject(new HaltedError(this.#halted));
    if (calls.length > MAX_PENDING) return Promise.reject(new Error(`a burst of ${calls.length} is over the limit of ${MAX_PENDING}`));
    const sent = this.#sendTail.then(() => this.#send(calls));
    this.#sendTail = sent.catch(() => undefined);
    return Promise.all(
      calls.map((call, i) => {
        const previous = this.#receiptTail;
        const done = sent.then((txs) => this.#awaitReceipt(call, txs[i] as SentTx, previous));
        this.#receiptTail = done.catch(() => undefined);
        return done;
      }),
    );
  }

  async #send(calls: readonly RelayerCall[]): Promise<SentTx[]> {
    await this.#waitForSlots(calls);
    this.#assertRunning();
    let kind = calls[0]?.kind;
    try {
      const fees = await this.#currentFees();
      const raws: Hex[] = [];
      for (const [i, call] of calls.entries()) {
        kind = call.kind;
        raws.push(await this.#o.transport.sign({ to: call.to, data: call.data, gas: this.#o.gas[call.kind], nonce: this.#nextNonce + i, ...fees }));
      }
      this.#nextNonce += calls.length;
      this.#inFlight += calls.length;
      // One by one, each only once the node took the one before: a refusal in the middle of a batch would leave the later
      // ones in the pool behind a nonce gap, where they could still execute after a restart.
      const sent: SentTx[] = [];
      for (const [i, raw] of raws.entries()) {
        kind = calls[i]?.kind;
        this.#assertRunning();
        const sentAtMs = this.#o.now();
        sent.push({ hash: await this.#o.transport.send(raw), sentAtMs });
      }
      return sent;
    } catch (error) {
      if (error instanceof HaltedError) throw error;
      return this.#fail(`${kind} could not be sent: ${safeReason(error)}`);
    }
  }

  async #awaitReceipt({ kind, handId }: RelayerCall, { hash, sentAtMs }: SentTx, previous: Promise<unknown>): Promise<TxReceipt> {
    // Receipts are read in send order, so only one poller runs at a time against the RPC.
    try {
      await previous;
    } catch {
      // A failure of an earlier receipt already halted the relayer.
    }
    this.#assertRunning();
    try {
      const receipt = await this.#o.transport.receipt(hash, this.#o.receiptTimeoutMs);
      this.#release();
      this.#o.onReceipt?.({ kind, handId, sentAtMs, seenAtMs: receipt.seenAtMs, blockNumber: receipt.blockNumber, blockTimestamp: receipt.blockTimestamp });
      if (receipt.gasUsed * receipt.effectiveGasPrice <= 0n) return this.#fail(`${kind} paid no fee (${hash})`);
      if (receipt.status !== "success") {
        // Only a request a player signed, openHand and removeSeat may fail alone; any other reverted hand-flow call means the table disagrees with the chain.
        // removeSeat loses a race against the player's own leave: the table re-reads the seat and halts only if it is still held.
        // openHand loses the same race (a direct leave, a revoked or expired session key, a pause): no hand opens and the table looks again.
        if (kind === "openHand" || kind === "buyIn" || kind === "requestLeave" || kind === "removeSeat") throw new CallRevertedError(kind);
        if (TIME_GATED.has(kind)) throw new TimeGatedRevertError(kind, receipt.blockNumber, hash);
        return this.#fail(`${kind} reverted (${hash})`);
      }
      return receipt;
    } catch (error) {
      if (error instanceof HaltedError || error instanceof CallRevertedError || error instanceof TimeGatedRevertError) throw error;
      this.#release();
      return this.#fail(`${kind} receipt failed: ${safeReason(error)}`);
    }
  }

  #fail(reason: string): never {
    this.halt(reason);
    throw new HaltedError(this.#halted ?? reason);
  }

  #assertRunning(): void {
    if (this.#halted !== null) throw new HaltedError(this.#halted);
  }

  #release(): void {
    if (this.#inFlight > 0) this.#inFlight -= 1;
    this.#slotWaiters.shift()?.();
  }

  async #waitForSlots(calls: readonly RelayerCall[]): Promise<void> {
    // settle reveals the server seed, so it is never sent behind a transaction that is not confirmed.
    const limit = calls.some((c) => c.kind === "settle") ? calls.length : MAX_PENDING;
    while (this.#inFlight + calls.length > limit && this.#halted === null) {
      await new Promise<void>((resolve) => this.#slotWaiters.push(resolve));
    }
  }

  /** One reading at a time; everyone who asks meanwhile gets the same one. */
  #refreshFees(): Promise<FeeReading> {
    const at = this.#o.now();
    this.#feeRead ??= this.#o.transport
      .feeData()
      .then((data) => (this.#fees = { at, ...data }))
      .finally(() => {
        this.#feeRead = null;
      });
    return this.#feeRead;
  }

  async #currentFees(): Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }> {
    const known = this.#fees;
    const { baseFee, tip: nodeTip } = known !== null && this.#o.now() - known.at <= FEE_MAX_AGE_MS ? known : await this.#refreshFees();
    if (baseFee === null) throw new Error("the latest block has no base fee");
    const tip = nodeTip < MAX_TIP_WEI ? nodeTip : MAX_TIP_WEI;
    const maxFeePerGas = baseFee * BASE_FEE_HEADROOM + tip;
    if (maxFeePerGas > this.#o.feeCeilingWei) {
      throw new Error(`fee ceiling: ${maxFeePerGas} wei per gas is above the ceiling ${this.#o.feeCeilingWei}`);
    }
    return { maxFeePerGas, maxPriorityFeePerGas: tip };
  }
}
