// Test TEL that the operator gives to a player: a plain transfer from the gift wallet to the player's own wallet. PlayerVault
// credits a deposit only to its sender, so the player deposits it. Nothing here can take TEL from anyone.
//
// A gift is never paid twice. Its id comes with the form, so sending the form again finds the same row. The signed bytes are
// stored before the broadcast, and only those bytes are ever sent again. One gift is open at a time (an index sees to it), so
// no two share a nonce, whatever number of processes runs.
import type { Address, Hex } from "viem";
import type { Db } from "../db/types";
import type { FaucetWallet, SignedTransfer } from "../faucet/wallet";

/** 1 TEL, ten million chips. A guard against a mistyped amount. */
export const MAX_GIFT_WEI = 10n ** 18n;
export const GIFTS_SHOWN = 25;
const REBROADCAST_AFTER_MS = 30_000;
/** A gift whose nonce was used by another transaction is given up only when this is seen twice, this far apart. */
const REPLACED_AFTER_MS = 10 * 60_000;
/** Receipts can show up late, so the newest given-up gifts are looked at again. */
const REPLACED_LOOKED_AT = 3;
/** Far longer than signing may take, so a row this old was left by a process that ended. */
const RESERVED_LEFT_MS = 60_000;
/** The web host gives up on a request after some 26 s, so every step has a limit and a late gift does not start. */
const CHAIN_STEP_MS = 3_000;
const RECEIPT_WAIT_MS = 5_000;
const START_WITHIN_MS = 10_000;

/** The dashboard owns this table and makes it itself, so that it can be updated without the game server. */
const SCHEMA = `create table if not exists admin_gifts (
  id uuid primary key,
  address text not null check (address ~ '^0x[0-9a-f]{40}$'),
  amount_wei numeric(78,0) not null check (amount_wei > 0),
  -- reserved: nothing was sent. sent: signed and handed to the chain. cancelled: nothing was sent and nothing will be.
  -- replaced: another transaction used its nonce, so it can never land.
  state text not null check (state in ('reserved', 'sent', 'confirmed', 'failed', 'cancelled', 'replaced')),
  nonce integer null,
  tx_hash text null,
  raw_tx text null,
  broadcast_at timestamptz null,
  replaced_seen_at timestamptz null,
  created_at timestamptz not null default now(),
  check (state in ('reserved', 'cancelled') or (nonce is not null and tx_hash is not null and raw_tx is not null and broadcast_at is not null))
);
create unique index if not exists admin_gifts_one_open on admin_gifts ((true)) where state in ('reserved', 'sent');`;

export type GiftState = "reserved" | "sent" | "confirmed" | "failed" | "cancelled" | "replaced";
export interface GiftRow {
  id: string;
  address: string;
  username: string | null;
  amount_wei: string;
  state: GiftState;
  tx_hash: string | null;
  created_at: Date;
}
export interface GiftRequest {
  id: string;
  /** Lower case. */
  address: string;
  amountWei: bigint;
}

/** Its message is for the operator. */
export class GiftError extends Error {}

export interface GiftDeps {
  /** A connection that may write. */
  db: Db;
  wallet: FaucetWallet;
  /** Accounts whose nonces another process uses: the relayer and the faucet. Null when the game server did not say. */
  busyAccounts: () => Promise<readonly (string | null | undefined)[] | null>;
  log: (reason: string, message: string) => void;
  now?: () => Date;
}

const reasonOf = (error: unknown): string => (error instanceof Error ? (error.message.split("\n")[0] ?? "error") : "error");

/** Rejects after `ms`. The work itself goes on, so only use it where a late end changes nothing. */
async function within<T>(work: Promise<T>, ms: number = CHAIN_STEP_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

const UNDER_WAY = "An earlier gift is still on its way. Try again in a minute.";

export class Gifts {
  readonly #deps: GiftDeps;
  readonly #now: () => Date;
  #queue: Promise<unknown> = Promise.resolve();
  #table: Promise<void> | null = null;
  #settling: Promise<void> | null = null;

  constructor(deps: GiftDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  /** On first use, and again after a failure, so that the dashboard starts and shows a database outage. */
  #ready(): Promise<void> {
    this.#table ??= this.#deps.db.exec(SCHEMA).then(() => undefined, (error: unknown) => {
      this.#table = null;
      throw error;
    });
    return this.#table;
  }

  get address(): Address {
    return this.#deps.wallet.address;
  }

  /** Null when the chain gives no answer. */
  balance(): Promise<bigint | null> {
    return within(this.#deps.wallet.balance()).catch(() => null);
  }

  /** Newest first, of one player or of all. */
  async list(address: string | null): Promise<GiftRow[]> {
    await this.#ready();
    return this.#deps.db.query<GiftRow>(
      `select g.id, g.address, p.username, g.amount_wei::text as amount_wei, g.state, g.tx_hash, g.created_at
       from admin_gifts g left join players p on p.address = g.address
       where $1::text is null or g.address = $1 order by g.created_at desc, g.id limit ${GIFTS_SHOWN}`,
      [address],
    );
  }

  give(request: GiftRequest): Promise<void> {
    const askedAt = this.#now().getTime();
    return this.#inTurn(() => this.#give(request, askedAt));
  }

  /** Looks at the open gift, if there is one, and notes how it ended. Never rejects. Calls during a look share it. */
  settle(): Promise<void> {
    this.#settling ??= this.#inTurn(async () => void (await this.#settleOpen()))
      .then(() => this.#lookAgain())
      .catch((error: unknown) => this.#deps.log(reasonOf(error), "gifts: the open gift could not be checked"))
      .finally(() => {
        this.#settling = null;
      });
    return this.#settling;
  }

  #inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#queue.then(work);
    this.#queue = turn.catch(() => undefined);
    return turn;
  }

  async #give({ id, address, amountWei }: GiftRequest, askedAt: number): Promise<void> {
    const { db, wallet, log } = this.#deps;
    if (amountWei <= 0n || amountWei > MAX_GIFT_WEI) throw new GiftError("The amount is outside the allowed range.");
    await this.#ready();
    const [known] = await db.query<{ address: string; amount_wei: string; state: GiftState }>("select address, amount_wei::text as amount_wei, state from admin_gifts where id = $1", [id]);
    if (known !== undefined) {
      if (known.address === address && known.amount_wei === amountWei.toString() && known.state !== "cancelled") return;
      throw new GiftError("This form was used before, so nothing was sent now. Fill in this new one.");
    }
    const [player] = await db.query<{ excluded_reason: string | null }>("select excluded_reason from players where address = $1", [address]);
    if (player === undefined) throw new GiftError("No registered player has this wallet.");
    if (player.excluded_reason !== null && player.excluded_reason !== "staff") throw new GiftError("This player is excluded from play, so no chips were sent.");
    const mine = wallet.address.toLowerCase();
    const busy = await this.#deps.busyAccounts();
    if (busy === null) throw new GiftError("The game server gives no answer, so the gift wallet could not be checked. Nothing was sent.");
    if (busy.some((a) => a?.toLowerCase() === mine)) throw new GiftError("The gift wallet is also the relayer's or the faucet's. Give it a key of its own.");
    const noAnswer = (): never => {
      throw new GiftError("The chain gives no answer. Nothing was sent.");
    };
    const underWay = await this.#settleOpen().catch(() => {
      throw new GiftError("The earlier gift could not be checked. Nothing was sent.");
    });
    if (underWay) throw new GiftError(UNDER_WAY);
    const [balance, gas] = await within(Promise.all([wallet.balance(), wallet.transferGasWei()])).catch(noAnswer);
    if (balance < amountWei + gas) throw new GiftError("The gift wallet does not hold enough. Nothing was sent.");

    // The operator may have stopped waiting and would not see this gift in the list yet.
    if (this.#now().getTime() - askedAt > START_WITHIN_MS) throw new GiftError("The chain answers too slowly. Nothing was sent.");

    const reserved = await db.query("insert into admin_gifts (id, address, amount_wei, state, created_at) values ($1, $2, $3::numeric, 'reserved', $4::timestamptz) on conflict do nothing returning id", [id, address, amountWei.toString(), this.#now().toISOString()]);
    if (reserved.length === 0) throw new GiftError(UNDER_WAY);
    let signed: SignedTransfer;
    try {
      signed = await within(wallet.prepare(address as Address, amountWei));
    } catch (error) {
      log(reasonOf(error), "gifts: the transfer could not be signed");
      await this.#mark(id, "cancelled");
      throw new GiftError("The transfer could not be signed. Nothing was sent.");
    }
    const stored = await db.query("update admin_gifts set state = 'sent', nonce = $2, tx_hash = $3, raw_tx = $4, broadcast_at = $5::timestamptz where id = $1 and state = 'reserved' returning id", [id, signed.nonce, signed.hash, signed.serialized, this.#now().toISOString()]);
    if (stored.length === 0) throw new GiftError("The gift was cancelled meanwhile. Nothing was sent.");
    // After an error the node may hold the transfer all the same. The chain decides, here or at a later look.
    await within(wallet.broadcast(signed.serialized)).catch((error: unknown) => log(reasonOf(error), "gifts: the broadcast gave no answer"));
    const status = await within(wallet.receiptStatus(signed.hash), RECEIPT_WAIT_MS).catch(() => null);
    if (status !== null) await this.#mark(id, status === "success" ? "confirmed" : "failed");
  }

  /** True while a gift is still under way. */
  async #settleOpen(): Promise<boolean> {
    const { db, wallet, log } = this.#deps;
    await this.#ready();
    const open = await db.query<{ id: string; nonce: number | null; tx_hash: Hex | null; raw_tx: Hex | null; broadcast_at: Date | null; replaced_seen_at: Date | null; created_at: Date }>(
      "select id, nonce, tx_hash, raw_tx, broadcast_at, replaced_seen_at, created_at from admin_gifts where state in ('reserved', 'sent')",
    );
    let underWay = false;
    const age = (since: Date): number => this.#now().getTime() - new Date(since).getTime();
    for (const { id, nonce, tx_hash: hash, raw_tx: raw, broadcast_at: at, replaced_seen_at: seen, created_at: created } of open) {
      if (nonce === null || hash === null || raw === null || at === null) {
        // Reserved: its transfer was not broadcast, and cancelling keeps it so.
        if (age(created) < RESERVED_LEFT_MS) underWay = true;
        else await db.query("update admin_gifts set state = 'cancelled' where id = $1 and state = 'reserved'", [id]);
        continue;
      }
      // The count first: a transfer mined between the two reads then shows its receipt and is not taken for replaced.
      const mined = await within(wallet.minedCount());
      const status = await within(wallet.findReceipt(hash));
      if (status !== null) {
        await this.#mark(id, status === "success" ? "confirmed" : "failed");
        continue;
      }
      if (mined > nonce) {
        // The nonce is used and no receipt shows. The node may only be behind, so one sight is noted and a later one decides.
        if (seen !== null && age(seen) >= REPLACED_AFTER_MS) {
          log(hash, "gifts: another transaction used the nonce of a gift");
          await this.#mark(id, "replaced");
          continue;
        }
        underWay = true;
        if (seen === null) await db.query("update admin_gifts set replaced_seen_at = $2::timestamptz where id = $1", [id, this.#now().toISOString()]);
        continue;
      }
      underWay = true;
      if (seen !== null) await db.query("update admin_gifts set replaced_seen_at = null where id = $1", [id]);
      if (age(at) < REBROADCAST_AFTER_MS) continue;
      await db.query("update admin_gifts set broadcast_at = $2::timestamptz where id = $1", [id, this.#now().toISOString()]);
      await within(wallet.broadcast(raw)).catch((error: unknown) => log(reasonOf(error), "gifts: the repeated broadcast was not taken"));
    }
    return underWay;
  }

  /** Corrects a given-up gift that landed after all. It holds up no gift, so it runs outside the queue. */
  async #lookAgain(): Promise<void> {
    const { db, wallet } = this.#deps;
    const rows = await db.query<{ id: string; tx_hash: Hex }>(`select id, tx_hash from admin_gifts where state = 'replaced' order by created_at desc limit ${REPLACED_LOOKED_AT}`);
    for (const { id, tx_hash: hash } of rows) {
      const status = await within(wallet.findReceipt(hash));
      if (status !== null) await db.query("update admin_gifts set state = $2 where id = $1 and state = 'replaced'", [id, status === "success" ? "confirmed" : "failed"]);
    }
  }

  async #mark(id: string, state: GiftState): Promise<void> {
    await this.#deps.db.query("update admin_gifts set state = $2 where id = $1 and state in ('reserved', 'sent')", [id, state]);
  }
}
