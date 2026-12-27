// A faucet wallet on a pretend chain with nonces, a pending pool and mining.
import type { Address, Hex } from "viem";
import type { FaucetWallet, SignedTransfer, TransferStatus } from "../src/faucet/wallet";

export interface FakeTransfer {
  to: Address;
  value: bigint;
  nonce: number;
  hash: Hex;
}

/** "lost": the node accepts the transfer and the answer never arrives. "rejected": it does not accept it. */
export type BroadcastMode = "accepted" | "lost" | "rejected";

export class FakeWallet implements FaucetWallet {
  funds: bigint;
  /** Every broadcast attempt, in order. */
  readonly sent: FakeTransfer[] = [];
  broadcastMode: BroadcastMode = "accepted";
  /** How a transfer ends while the claim that sent it waits. */
  outcome: TransferStatus | "timeout" = "success";
  balanceFails = false;
  prepareFails = false;
  receiptReadFails = false;
  /** Runs once after the next read of the mined count or of a receipt: the chain moves between two reads. */
  afterNextRead: (() => void) | null = null;
  /** Runs once while the next transfer is being signed. */
  onPrepare: (() => Promise<void>) | null = null;
  /** What the vault's `sponsor()` answers; null: a vault without that function. */
  vaultSponsor: Address | null = null;
  sponsorReads = 0;
  /** What the vault's `paused()` answers. */
  vaultPaused = false;
  /** Lower-case accounts with a compliance flag. */
  readonly flaggedOwners = new Set<string>();
  simulation: "succeeds" | "reverts" | "fails" = "succeeds";
  /** Appended to the error of a broadcast that gives no answer, as a node's message may quote the call. */
  errorDetail = "";
  readonly #data = new Map<Hex, Hex>();
  readonly #signed = new Map<Hex, FakeTransfer>();
  readonly #pool = new Map<number, Hex>();
  /** Addresses whose transfers revert. */
  readonly reverting = new Set<string>();
  /** How long the node answering receipt reads lags the one counting nonces, by `clock`. */
  receiptLagMs = 0;
  clock: () => number = () => 0;
  /** While set, the count is answered by a node that has only seen this many mined. */
  staleCount: number | null = null;
  readonly #receipts = new Map<Hex, { status: TransferStatus; at: number }>();
  readonly #received = new Map<string, bigint>();
  #mined = 0;
  #next = 0;
  #out = 0n;

  constructor(
    readonly address: Address,
    funds: bigint,
    readonly gas: bigint,
  ) {
    this.funds = funds;
  }

  get left(): bigint {
    return this.#out;
  }

  received(address: string): bigint {
    return this.#received.get(address.toLowerCase()) ?? 0n;
  }

  /** How many different transfers were ever broadcast, to one address or to all. */
  transfers(to?: string): number {
    const hashes = this.sent.filter((s) => to === undefined || s.to.toLowerCase() === to).map((s) => s.hash);
    return new Set(hashes).size;
  }

  /** Transfers the node holds and has not mined, lowest nonce first. */
  pooled(): FakeTransfer[] {
    return [...this.#pool.values()].map((hash) => this.#signed.get(hash) as FakeTransfer).sort((a, b) => a.nonce - b.nonce);
  }

  /** The pooled transfer the chain could include now; none while its nonce has a gap. */
  nextToMine(): FakeTransfer | undefined {
    const hash = this.#pool.get(this.#mined);
    return hash === undefined ? undefined : this.#signed.get(hash);
  }

  async balance(): Promise<bigint> {
    if (this.balanceFails) throw new Error("rpc down");
    return this.funds;
  }

  async transferGasWei(): Promise<bigint> {
    return this.gas;
  }

  async sponsorOf(): Promise<Address> {
    this.sponsorReads += 1;
    if (this.vaultSponsor === null) throw new Error("execution reverted");
    return this.vaultSponsor;
  }

  async pausedOf(): Promise<boolean> {
    return this.vaultPaused;
  }

  async flaggedIn(_vault: Address, who: Address): Promise<boolean> {
    return this.flaggedOwners.has(who.toLowerCase());
  }

  async simulate(): Promise<boolean> {
    if (this.simulation === "fails") throw new Error("rpc down");
    return this.simulation === "succeeds";
  }

  get signedCount(): number {
    return this.#signed.size;
  }

  /** The call data of a signed transfer; none for a plain one. */
  dataOf(hash: Hex): Hex | undefined {
    return this.#data.get(hash);
  }

  async prepare(to: Address, value: bigint, call?: { data: Hex }): Promise<SignedTransfer> {
    await new Promise((r) => setTimeout(r, 1));
    const hook = this.onPrepare;
    this.onPrepare = null;
    await hook?.();
    if (this.prepareFails) throw new Error("rpc down");
    let nonce = this.#mined;
    while (this.#pool.has(nonce)) nonce += 1;
    this.#next += 1;
    const hash: Hex = `0x${this.#next.toString(16).padStart(64, "0")}`;
    this.#signed.set(hash, { to, value, nonce, hash });
    if (call) this.#data.set(hash, call.data);
    return { nonce, hash, serialized: hash };
  }

  async broadcast(serialized: Hex): Promise<void> {
    const transfer = this.#signed.get(serialized) as FakeTransfer;
    this.sent.push(transfer);
    if (this.broadcastMode !== "rejected") {
      // As a node does: it refuses a used nonce and a transaction it already holds.
      if (transfer.nonce < this.#mined) throw new Error("nonce too low");
      if (this.#pool.get(transfer.nonce) === transfer.hash) throw new Error("already known");
      this.#pool.set(transfer.nonce, transfer.hash);
    }
    if (this.broadcastMode !== "accepted") throw new Error(`no answer from the node ${this.errorDetail}`.trim());
  }

  async minedCount(): Promise<number> {
    if (this.receiptReadFails) throw new Error("rpc down");
    const count = this.staleCount ?? this.#mined;
    this.#moveOn();
    return count;
  }

  async findReceipt(hash: Hex): Promise<TransferStatus | null> {
    if (this.receiptReadFails) throw new Error("rpc down");
    const status = this.#visible(hash);
    this.#moveOn();
    return status;
  }

  async receiptStatus(hash: Hex): Promise<TransferStatus> {
    const next = this.#signed.get(hash)?.nonce === this.#mined;
    if (this.outcome === "timeout" || !next || this.#pool.get(this.#mined) !== hash) throw new Error("no receipt in time");
    this.mine(hash, this.outcome);
    const status = this.#visible(hash);
    if (status === null) throw new Error("no receipt in time");
    return status;
  }

  /** The chain includes a pooled transfer whose nonce is next. */
  mine(hash: Hex, status: TransferStatus = "success"): void {
    const transfer = this.#signed.get(hash) as FakeTransfer;
    if (this.#pool.get(transfer.nonce) !== hash || transfer.nonce !== this.#mined) throw new Error("this transfer cannot be mined now");
    this.#pool.delete(transfer.nonce);
    this.#mined += 1;
    const outcome = this.reverting.has(transfer.to.toLowerCase()) ? "reverted" : status;
    this.#receipts.set(hash, { status: outcome, at: this.clock() });
    if (outcome !== "success") return;
    this.funds -= transfer.value;
    this.#out += transfer.value;
    this.#received.set(transfer.to.toLowerCase(), this.received(transfer.to) + transfer.value);
  }

  /** The node forgets a pooled transfer: it is never mined. */
  drop(hash: Hex): void {
    const transfer = this.#signed.get(hash) as FakeTransfer;
    if (this.#pool.get(transfer.nonce) === hash) this.#pool.delete(transfer.nonce);
  }

  #visible(hash: Hex): TransferStatus | null {
    const receipt = this.#receipts.get(hash);
    return receipt && this.clock() - receipt.at >= this.receiptLagMs ? receipt.status : null;
  }

  #moveOn(): void {
    const hook = this.afterNextRead;
    this.afterNextRead = null;
    hook?.();
  }
}
