import type { Address, Hash, Transaction, TransactionReceipt } from "viem";
import { assertFeePositive, capFees } from "./funded.js";
import { toTxRecord, type TxRecord, type Unconfirmed } from "./results.js";
import type { Signer, TxRequest } from "./signer.js";

// Most transactions one sender may have pending at once. reth's default per-sender pool limit is 16; that is not verified
// for Telcoin Network, so the suite stays below it: when this many are pending it waits for their receipts first.
export const MAX_IN_FLIGHT = 15;

export interface Confirmed {
  hash: Hash;
  nonce: number;
  tx: Transaction;
  receipt: TransactionReceipt;
  record: TxRecord;
  /** Milliseconds from just before the send to the receipt; includes the 1 s polling interval of the receipt wait. */
  receiptMs: number;
  /** Date.now() just before the send. */
  sentAt: number;
}

export interface Sent {
  hash: Hash;
  nonce: number;
  sentAt: number;
}

export type ProbeResult = { ok: true; sent: Sent } | { ok: false; message: string };

const firstLine = (error: unknown): string => (error instanceof Error ? error.message.split("\n")[0] ?? "error" : "error");

/**
 * One nonce line for the one test key. After any failed send or wait the rig is poisoned: every later send throws, so
 * nothing keeps spending after a failure (vitest does not cancel a timed-out async test).
 */
export class Rig {
  private nonce = 0;
  private fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | undefined;
  private poisonReason: string | undefined;
  private accepted = 0;
  private pending: Sent[] = [];
  private committedGasLimit = 0n;
  private allSent: Sent[] = [];
  private confirmedRecords: TxRecord[] = [];
  private confirmedHashes = new Set<string>();

  constructor(readonly signer: Signer) {}

  get address(): Address {
    return this.signer.address;
  }

  get poisoned(): string | undefined {
    return this.poisonReason;
  }

  /** Sum of the gas limits of every transaction accepted so far. */
  get gasLimitCommitted(): bigint {
    return this.committedGasLimit;
  }

  /** Records of every transaction whose receipt was read, for the failed-run file. */
  confirmedSoFar(): TxRecord[] {
    return [...this.confirmedRecords];
  }

  /** Transactions the node accepted whose receipt never arrived, so the spend can be traced. */
  sentButUnconfirmed(): Unconfirmed[] {
    return this.allSent.filter((s) => !this.confirmedHashes.has(s.hash)).map((s) => ({ hash: s.hash, nonce: s.nonce }));
  }

  poison(reason: string): void {
    this.poisonReason ??= reason;
  }

  /** Reads the next nonce from the node, pending included. */
  async resync(): Promise<number> {
    this.nonce = await this.signer.guard(() => this.signer.publicClient.getTransactionCount({ address: this.address, blockTag: "pending" }));
    return this.nonce;
  }

  takeNonce(): number {
    const n = this.nonce;
    this.nonce += 1;
    return n;
  }

  /** Fresh fee fields from the latest block; throws above the fee ceiling. Call at the start of every test. */
  async refreshFees(): Promise<void> {
    const { publicClient, guard } = this.signer;
    const [block, tip] = await guard(() => Promise.all([publicClient.getBlock(), publicClient.estimateMaxPriorityFeePerGas()]));
    this.fees = capFees(block.baseFeePerGas ?? null, tip);
  }

  feeFields(): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
    if (this.fees === undefined) throw new Error("fees were not refreshed");
    return this.fees;
  }

  private assertUsable(): void {
    if (this.poisonReason !== undefined) throw new Error(`the rig is poisoned, nothing more is sent: ${this.poisonReason}`);
  }

  private async fail(context: string, error: unknown, detail?: string): Promise<never> {
    const message = `${firstLine(error)}${detail !== undefined ? ` (${detail})` : ""}`;
    try {
      await this.resync();
    } catch {
      // The node is unreachable; the poison below still stops every later send.
    }
    this.poison(`${context}: ${message}`);
    throw new Error(`${context} after ${this.accepted} transaction(s) were accepted: ${message}`);
  }

  /** Resolves true when it had to wait for receipts. */
  private async waitForRoom(): Promise<boolean> {
    if (this.pending.length < MAX_IN_FLIGHT) return false;
    const last = this.pending[this.pending.length - 1] as Sent;
    try {
      await this.signer.waitForReceipt(last.hash);
    } catch (error) {
      return this.fail("waiting for pending transactions", error);
    }
    this.pending = [];
    return true;
  }

  /**
   * Before every send: make room, then check the rig again, because a test that timed out while blocked here can wake
   * after the rig was poisoned. After a real wait the fees are refreshed, since a long pipeline outlives its first reading.
   */
  private async prepare(): Promise<void> {
    this.assertUsable();
    const waited = await this.waitForRoom();
    this.assertUsable();
    if (waited) {
      await this.refreshFees();
      this.assertUsable();
    }
  }

  /** Sends with the next nonce (or the given one) and does not wait. A failed send resyncs the nonce and poisons the rig. */
  async send(request: TxRequest, nonce?: number): Promise<Sent> {
    await this.prepare();
    const used = nonce ?? this.takeNonce();
    const sentAt = Date.now();
    const fees = this.feeFields();
    try {
      const hash = await this.signer.send({ ...request, ...fees, nonce: used });
      return this.accept({ hash, nonce: used, sentAt }, request.gas ?? 0n);
    } catch (error) {
      const detail = `offered maxFeePerGas ${fees.maxFeePerGas}, maxPriorityFeePerGas ${fees.maxPriorityFeePerGas}, gas limit ${request.gas ?? "estimated"}, nonce ${used}`;
      return this.fail(`send with nonce ${used} failed`, error, detail);
    }
  }

  /**
   * A send whose rejection is an expected feature answer. Returns the message instead of poisoning; the caller classifies
   * it, and poisons through `poison` if it is not a clear answer. The nonce is not taken from the counter.
   */
  async probe(nonce: number, gas: bigint, submit: () => Promise<Hash>): Promise<ProbeResult> {
    await this.prepare();
    const sentAt = Date.now();
    try {
      const hash = await submit();
      return { ok: true, sent: this.accept({ hash, nonce, sentAt }, gas) };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  private accept(sent: Sent, gas: bigint): Sent {
    this.accepted += 1;
    this.committedGasLimit += gas;
    this.pending.push(sent);
    this.allSent.push(sent);
    return sent;
  }

  async confirm(sent: Sent, timeoutMs?: number): Promise<Confirmed> {
    let receipt: TransactionReceipt;
    try {
      receipt = await this.signer.waitForReceipt(sent.hash, timeoutMs);
    } catch (error) {
      return this.fail(`waiting for the receipt of ${sent.hash}`, error);
    }
    this.pending = this.pending.filter((p) => p.hash !== sent.hash);
    const receiptMs = Date.now() - sent.sentAt;
    const tx = await this.signer.guard(() => this.signer.publicClient.getTransaction({ hash: sent.hash }));
    assertFeePositive(receipt);
    const record = toTxRecord(tx, receipt);
    this.confirmedRecords.push(record);
    this.confirmedHashes.add(sent.hash);
    return { hash: sent.hash, nonce: sent.nonce, tx, receipt, record, receiptMs, sentAt: sent.sentAt };
  }

  async sendAndConfirm(request: TxRequest): Promise<Confirmed> {
    return this.confirm(await this.send(request));
  }

  /**
   * Sends every request in order, at most MAX_IN_FLIGHT pending at a time, then waits for the last receipt and reads the
   * others. Valid because the nonce line fixes the order on chain. A failed send poisons the rig and stops the pipeline.
   */
  async pipeline(requests: readonly TxRequest[]): Promise<Confirmed[]> {
    await this.refreshFees();
    const sent: Sent[] = [];
    for (const request of requests) sent.push(await this.send(request));
    const last = sent[sent.length - 1];
    if (last === undefined) return [];
    const lastConfirmed = await this.confirm(last);
    const confirmed: Confirmed[] = [];
    for (const s of sent.slice(0, -1)) confirmed.push(await this.confirm(s));
    confirmed.push(lastConfirmed);
    return confirmed;
  }
}

export function requireSuccess(confirmed: readonly Confirmed[], label: string): void {
  confirmed.forEach((c, i) => {
    if (c.receipt.status !== "success") throw new Error(`${label}: transaction ${i} (${c.hash}) reverted`);
  });
}
