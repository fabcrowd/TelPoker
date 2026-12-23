// The test-TEL claim: one per account, capped per UTC day, sent from the faucet's own wallet one at a time.
import type { ApiErrorCode, FaucetClaimView, FaucetView } from "@telcoinpoker/shared";
import { getAddress, type Address, type Hex } from "viem";
import type { FaucetClaimRow, FaucetRepo } from "../repos/faucet";
import { safeReason } from "../table/types";
import type { FaucetWallet } from "./wallet";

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
const inProgress = (): FaucetError => new FaucetError(409, "FAUCET_CLAIMED", "This account's claim is still in progress. Please try again in a few minutes.");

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

  async view(caller: Address | null): Promise<FaucetView> {
    const { repo, claimWei } = this.#deps;
    const row = caller ? await repo.find(caller) : null;
    const claim = row?.confirmedAt && row.txHash ? claimView(row.amountWei, row.txHash, row.createdAt) : null;
    const available = (await this.#claimsLeftToday()) && (await this.#funded());
    return { enabled: true, amountWei: claimWei.toString(), available, claim };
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
    // Before the queue: an account that has claimed need not wait for other people's transfers.
    if ((await this.#deps.repo.find(address))?.confirmedAt) throw claimed();
    const turn = this.#queue.then(() => this.#claimInTurn(address, clientKey));
    this.#queue = turn.catch(() => undefined);
    return turn;
  }

  async #claimInTurn(address: Address, clientKey: string): Promise<FaucetClaimView> {
    const { repo, claimWei, ipDailyClaims, now } = this.#deps;
    const row = await repo.find(address);
    const resolved = row ? await this.#resolve(address, row) : null;
    if (resolved) return resolved;
    const createdAt = now();
    if ((await repo.countSince(utcDayStart(createdAt), clientKey)) >= ipDailyClaims) {
      throw new FaucetError(429, "RATE_LIMITED", "Too many claims from your network today. Please try again tomorrow.");
    }
    if (!(await this.#claimsLeftToday()) || !(await this.#funded())) throw unavailable();
    if (!(await repo.reserve({ address, amountWei: claimWei, clientKey, createdAt }))) throw claimed();
    const txHash = await this.#send(address);
    await this.#awaitReceipt(address, txHash);
    await repo.confirm(address, now());
    return claimView(claimWei, txHash, createdAt);
  }

  /**
   * Settles what an earlier attempt left behind: the claim when its transfer has landed, null when the row was released
   * and a new transfer may be sent.
   */
  async #resolve(address: Address, row: FaucetClaimRow): Promise<FaucetClaimView | null> {
    const { repo, wallet, receiptTimeoutMs, log, now } = this.#deps;
    if (row.confirmedAt) throw claimed();
    const age = now().getTime() - row.createdAt.getTime();
    if (row.txHash === null) {
      // The process ended between reserving and sending.
      if (age <= receiptTimeoutMs) throw inProgress();
    } else {
      const status = await wallet.findReceipt(row.txHash).catch((error: unknown) => {
        log.error({ reason: safeReason(error), to: address, txHash: row.txHash }, "faucet: the receipt could not be read");
        throw unavailable();
      });
      if (status === "success") {
        await repo.confirm(address, now());
        return claimView(row.amountWei, row.txHash, row.createdAt);
      }
      if (status === null && age <= 2 * receiptTimeoutMs) throw inProgress();
    }
    log.error({ to: address, txHash: row.txHash, ageMs: age }, "faucet: an unfinished claim is released");
    await repo.release(address);
    return null;
  }

  /** Sends and notes the hash at once; releases the reservation when the node refuses the transfer. */
  async #send(address: Address): Promise<Hex> {
    const { repo, wallet, claimWei, log } = this.#deps;
    const txHash = await wallet.send(getAddress(address), claimWei).catch(async (error: unknown) => {
      log.error({ reason: safeReason(error), to: address }, "faucet: the transfer could not be sent");
      await repo.release(address);
      throw unavailable();
    });
    await repo.markSent(address, txHash);
    return txHash;
  }

  /** Without a receipt the row stays as sent, and a later claim settles it. */
  async #awaitReceipt(address: Address, txHash: Hex): Promise<void> {
    const { repo, wallet, log } = this.#deps;
    const status = await wallet.receiptStatus(txHash).catch((error: unknown) => {
      log.error({ reason: safeReason(error), to: address, txHash }, "faucet: no receipt yet");
      throw unavailable();
    });
    if (status === "success") return;
    log.error({ to: address, txHash }, "faucet: the transfer reverted");
    await repo.release(address);
    throw unavailable();
  }

  async #claimsLeftToday(): Promise<boolean> {
    const { repo, dailyClaims, now } = this.#deps;
    return (await repo.countSince(utcDayStart(now()))) < dailyClaims;
  }

  /** False also when the chain cannot be asked. */
  async #funded(): Promise<boolean> {
    const { wallet, claimWei, log } = this.#deps;
    try {
      const [balance, gas] = await Promise.all([wallet.balance(), wallet.transferGasWei()]);
      return balance >= claimWei + gas;
    } catch (error) {
      log.error({ reason: safeReason(error) }, "faucet: the chain could not be read");
      return false;
    }
  }
}
