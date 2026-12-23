// The test-TEL claim: at most the claim amount per account in total, capped per UTC day, sent from the faucet's own
// wallet one at a time.
import type { ApiErrorCode, FaucetClaimView, FaucetView } from "@telcoinpoker/shared";
import { getAddress, type Address, type Hex } from "viem";
import type { FaucetClaimRow, FaucetRepo, FaucetSettledRow } from "../repos/faucet";
import { safeReason } from "../table/types";
import type { FaucetWallet, SignedTransfer } from "./wallet";

export class FaucetError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "FaucetError";
  }
}

export interface FaucetLogger {
  error(obj: object, msg: string): void;
  debug(obj: object, msg: string): void;
}

export interface FaucetDeps {
  repo: FaucetRepo;
  wallet: FaucetWallet;
  claimWei: bigint;
  dailyClaims: number;
  ipDailyClaims: number;
  receiptTimeoutMs: number;
  log: FaucetLogger;
  now: () => Date;
}

const unavailable = (): FaucetError => new FaucetError(503, "FAUCET_UNAVAILABLE", "No test TEL can be sent right now. Please try again later.");
const claimed = (): FaucetError => new FaucetError(409, "FAUCET_CLAIMED", "This account has already claimed its test TEL.");
const pending = (): FaucetError => new FaucetError(409, "FAUCET_PENDING", "Your test TEL is on its way. Please check again in a few minutes.");

// No word about the public faucet: the page puts its own line with the link under every refusal.
const failed = (): FaucetError =>
  new FaucetError(409, "FAUCET_CLAIMED", "The transfer of test TEL to this wallet failed and will not be tried again.");

const claimView = (amountWei: bigint, txHash: Hex, createdAt: Date): FaucetClaimView => ({
  amountWei: amountWei.toString(),
  txHash,
  claimedAt: createdAt.toISOString(),
});

const utcDayStart = (at: Date): Date => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));

export class FaucetService {
  readonly #deps: FaucetDeps;
  /** Claims run one after another, so nonces stay in order and the caps and the balance are never read stale. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(deps: FaucetDeps) {
    this.#deps = deps;
  }

  async view(caller: Address | null, clientKey: string | null = null): Promise<FaucetView> {
    const { claimWei, repo } = this.#deps;
    // Before the counts: a row that is released here no longer counts.
    const { claim, amountWei, failed } = caller ? await this.#ownStanding(caller) : { claim: null, amountWei: claimWei, failed: false };
    // A claim would be refused for good, so none is offered, whatever the caps and the balance say.
    if (failed) return { enabled: true, amountWei: amountWei.toString(), available: false, claim: null, failed: true };
    const available = (await this.#claimsLeftToday()) && (await this.#funded(amountWei));
    const view: FaucetView = { enabled: true, amountWei: amountWei.toString(), available, claim };
    if (!available || claim || clientKey === null || !(await this.#networkUsedUp(clientKey, this.#deps.now()))) return view;
    // A claim already in flight is settled before the cap is looked at, so its account may still ask. A confirmed row
    // means a top-up, which the cap refuses like a first claim.
    const row = caller ? await repo.find(caller) : null;
    if (row && !row.confirmedAt) return view;
    return { ...view, available: false, networkLimited: true };
  }

  async health(): Promise<{ address: Address; balanceWei: bigint | null }> {
    const { wallet, log } = this.#deps;
    const balanceWei = await wallet.balance().catch((error: unknown) => {
      log.error({ reason: safeReason(error) }, "faucet: the balance could not be read");
      return null;
    });
    return { address: wallet.address, balanceWei };
  }

  async claim(address: Address, clientKey: string): Promise<FaucetClaimView> {
    // Before the queue: an account that can have no more need not wait for other people's transfers.
    const known = await this.#deps.repo.find(address);
    if (known?.failedAt) throw failed();
    if (known?.confirmedAt && (await this.#standing(address, known)).owed <= 0n) throw claimed();
    const turn = this.#queue.then(() => this.#claimInTurn(address, clientKey));
    this.#queue = turn.catch(() => undefined);
    return turn;
  }

  async #claimInTurn(address: Address, clientKey: string): Promise<FaucetClaimView> {
    const { repo, now } = this.#deps;
    const row = await repo.find(address);
    const confirmed = row?.confirmedAt ? row : null;
    const resolved = row && !confirmed ? await this.#resolve(address, row) : null;
    if (resolved) return resolved;
    const { owed } = await this.#standing(address, confirmed);
    if (owed <= 0n) throw claimed();
    const createdAt = now();
    // Other accounts' rows in flight are counted as they stand: asking the chain about each one here is not worth it,
    // and counting a row that will turn out released only makes the caps stricter.
    if (await this.#networkUsedUp(clientKey, createdAt)) {
      throw new FaucetError(429, "RATE_LIMITED", "Too many claims from your network today. Please try again tomorrow.");
    }
    if (!(await this.#claimsLeftToday()) || !(await this.#funded(owed))) throw unavailable();
    // Only now, so a refused top-up leaves the confirmed row where it is.
    if (confirmed?.txHash) await repo.setAside(address, confirmed.txHash);
    if (!(await repo.reserve({ address, amountWei: owed, clientKey, createdAt }))) throw claimed();
    const txHash = await this.#send(address, owed);
    await this.#awaitReceipt(address, txHash);
    await repo.confirm(address, txHash, now());
    return claimView(owed, txHash, createdAt);
  }

  /**
   * What the account received in confirmed transfers, and what it may still have of the claim amount. `row` is its
   * current row; `latest` is the last transfer set aside.
   */
  async #standing(address: Address, row: FaucetClaimRow | null): Promise<{ owed: bigint; received: bigint; latest: FaucetSettledRow | undefined }> {
    const { repo, claimWei } = this.#deps;
    // The row was read first and may have been set aside since: it must not count twice.
    const settled = (await repo.settled(address)).filter((s) => s.txHash !== row?.txHash);
    const received = settled.reduce((sum, s) => sum + s.amountWei, row?.confirmedAt ? row.amountWei : 0n);
    return { owed: claimWei - received, received, latest: settled[0] };
  }

  /**
   * For the view, after settling a row in flight: what a claim would give, or, when the account can have no more, all it
   * received with its last confirmed transfer. A chain that cannot be read leaves the row as it is.
   */
  async #ownStanding(address: Address): Promise<{ claim: FaucetClaimView | null; amountWei: bigint; failed?: true }> {
    const { repo, claimWei, log } = this.#deps;
    const full = { claim: null, amountWei: claimWei };
    let row = await repo.find(address);
    if (row && !row.confirmedAt && !row.failedAt) {
      const { txHash } = row;
      await this.#settle(address, row).catch((error: unknown) => {
        log.error({ reason: safeReason(error), to: address, txHash }, "faucet: the claim could not be checked");
      });
      row = await repo.find(address);
    }
    const confirmed = row?.confirmedAt ? row : null;
    const unfinished = row !== null && confirmed === null;
    const { owed, received, latest } = await this.#standing(address, confirmed);
    // A first claim that failed or is in flight.
    if (unfinished && !latest) return row?.failedAt ? { ...full, failed: true } : full;
    // A failed top-up is final, so nothing is offered for it.
    if (!(unfinished && row?.failedAt) && owed > 0n) return { claim: null, amountWei: owed };
    const shown = confirmed ?? latest;
    return shown?.txHash ? { claim: claimView(received, shown.txHash, shown.createdAt), amountWei: unfinished ? 0n : claimWei } : full;
  }

  /**
   * What an earlier attempt left behind, for a claim: the claim when its transfer has landed, null when a new transfer
   * may be sent. The row is not confirmed.
   */
  async #resolve(address: Address, row: FaucetClaimRow): Promise<FaucetClaimView | null> {
    if (row.failedAt) throw failed();
    const outcome = await this.#settle(address, row).catch((error: unknown) => {
      this.#deps.log.error({ reason: safeReason(error), to: address, txHash: row.txHash }, "faucet: the claim could not be checked");
      throw unavailable();
    });
    if (outcome === "inFlight") throw pending();
    if (outcome === "failed") throw failed();
    return outcome === "released" ? null : outcome;
  }

  /**
   * Judges an unconfirmed row by what the chain says, never by the age of a signed transfer: releasing one that can
   * still land would pay the account twice. Age counts only for a row with no transfer, of which nothing was broadcast.
   */
  async #settle(address: Address, row: FaucetClaimRow): Promise<FaucetClaimView | "released" | "inFlight" | "failed"> {
    const { repo, wallet, receiptTimeoutMs, log, now } = this.#deps;
    const { txHash, nonce } = row;
    if (txHash === null || nonce === null) {
      if (now().getTime() - row.createdAt.getTime() <= receiptTimeoutMs) return "inFlight";
    } else {
      // The count first: a transfer mined between the two reads then shows its receipt and is not taken for replaced.
      const mined = await wallet.minedCount();
      const status = await wallet.findReceipt(txHash);
      if (status === "success") {
        await repo.confirm(address, txHash, now());
        return claimView(row.amountWei, txHash, row.createdAt);
      }
      if (status === "reverted") {
        await this.#fail(address, txHash);
        return "failed";
      }
      if (mined <= nonce) {
        // Only two sightings in a row release: this one breaks the row of them.
        if (row.replacedSeenAt !== null) await repo.clearReplaced(address, txHash);
        await this.#rebroadcast(address, row);
        return "inFlight";
      }
      // The nonce is used and no receipt shows. The node answering for receipts may lag the one counting, so one sight
      // is only noted: release needs the same again a receipt timeout later, with no other sight of the row between.
      if (row.replacedSeenAt === null || now().getTime() - row.replacedSeenAt.getTime() < receiptTimeoutMs) {
        await repo.noteReplaced(address, txHash, now());
        return "inFlight";
      }
    }
    log.error({ to: address, txHash, nonce }, "faucet: an unfinished claim is released");
    await repo.release(address, txHash);
    return "released";
  }

  /**
   * The node may not hold a transfer in flight: it was rejected or dropped. The stored bytes are sent again, never a new
   * signature or price, so the hash cannot change and no second payment can come of it. At most once per receipt timeout.
   */
  async #rebroadcast(address: Address, row: FaucetClaimRow): Promise<void> {
    const { repo, wallet, receiptTimeoutMs, log, now } = this.#deps;
    const { txHash, rawTx } = row;
    if (txHash === null || rawTx === null) return;
    const at = now();
    if (!(await repo.takeRebroadcast(address, txHash, at, new Date(at.getTime() - receiptTimeoutMs)))) return;
    await wallet.broadcast(rawTx).catch((error: unknown) => {
      // "Already known" and "nonce too low" land here too: the next look at the chain decides.
      log.debug({ reason: safeReason(error), to: address, txHash }, "faucet: the rebroadcast was not taken");
    });
  }

  /**
   * Signs, stores the nonce, hash and bytes, then broadcasts, in that order: whatever the node was given can be looked up.
   * Nothing is broadcast when a step before it fails.
   */
  async #send(address: Address, amountWei: bigint): Promise<Hex> {
    const { repo, wallet, log, now } = this.#deps;
    let signed: SignedTransfer;
    try {
      signed = await wallet.prepare(getAddress(address), amountWei);
      if (!(await repo.markSent(address, signed, now()))) throw new Error("the reservation was released");
    } catch (error) {
      log.error({ reason: safeReason(error), to: address }, "faucet: the transfer could not be prepared");
      await repo.release(address, null);
      throw unavailable();
    }
    await wallet.broadcast(signed.serialized).catch((error: unknown) => {
      // The node may have taken it all the same, so the row stays and the chain decides.
      log.error({ reason: safeReason(error), to: address, txHash: signed.hash }, "faucet: the broadcast gave no answer");
      throw pending();
    });
    return signed.hash;
  }

  /** Without a receipt the row stays as sent, and a later request settles it. */
  async #awaitReceipt(address: Address, txHash: Hex): Promise<void> {
    const { wallet, log } = this.#deps;
    const status = await wallet.receiptStatus(txHash).catch((error: unknown) => {
      log.error({ reason: safeReason(error), to: address, txHash }, "faucet: no receipt yet");
      throw pending();
    });
    if (status === "success") return;
    await this.#fail(address, txHash);
    throw failed();
  }

  /** A recipient that reverts gets no second attempt: each one costs the faucet gas. */
  async #fail(address: Address, txHash: Hex): Promise<void> {
    const { repo, log, now } = this.#deps;
    log.error({ to: address, txHash }, "faucet: the transfer reverted");
    await repo.markFailed(address, txHash, now());
  }

  async #networkUsedUp(clientKey: string, at: Date): Promise<boolean> {
    return (await this.#deps.repo.countSince(utcDayStart(at), clientKey)) >= this.#deps.ipDailyClaims;
  }

  async #claimsLeftToday(): Promise<boolean> {
    const { repo, dailyClaims, now } = this.#deps;
    return (await repo.countSince(utcDayStart(now()))) < dailyClaims;
  }

  /** False also when the chain cannot be asked. */
  async #funded(amountWei: bigint): Promise<boolean> {
    const { wallet, log } = this.#deps;
    try {
      const [balance, gas] = await Promise.all([wallet.balance(), wallet.transferGasWei()]);
      return balance >= amountWei + gas;
    } catch (error) {
      log.error({ reason: safeReason(error) }, "faucet: the chain could not be read");
      return false;
    }
  }
}
