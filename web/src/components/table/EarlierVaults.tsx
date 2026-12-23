"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { lobbyBalanceAt, withdrawCallAt, type CallData } from "../../lib/table/chain";
import { exactLabel, balanceText, shortAddress, walletNote, withWalletNote } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import { requestBusy } from "../../lib/table/renewKey";
import { EARLIER_WITHDRAW_LABEL } from "../../lib/table/tx";
import type { TxList } from "../../lib/table/useTxList";
import type { Eip1193Provider } from "../../lib/wallet";
import { EarlierSeats } from "./EarlierSeats";
import styles from "./Table.module.css";

const REFRESH_MS = 10_000;

export interface EarlierVaultsProps {
  owner: Address;
  /** The read-only reader (never the signing path). */
  reader: Eip1193Provider;
  vaults: Address[];
  txs: TxList;
}

/**
 * Balances the owner still has in an earlier PlayerVault (an earlier deployment of the slice). Only a row with a balance shows, and it
 * offers one thing: withdraw all of it to the owner's wallet. No deposit and no session key for an earlier vault. A seat still held at a
 * table of that deployment shows below, with its way out (EarlierSeats).
 */
export function EarlierVaults({ owner, reader, vaults, txs }: EarlierVaultsProps) {
  const [balances, setBalances] = useState<Record<string, bigint>>({});
  // When each vault's withdrawal in flight started. The ref stops a second click before the next render; the state draws it.
  const inFlight = useRef<Record<string, number>>({});
  const [started, setStarted] = useState<Record<string, number>>({});
  // Each vault's own call, to tell its record in the list from another vault's.
  const calls = useRef<Record<string, CallData>>({});
  // Re-read after a transaction ends (its status changes) and on a slow timer.
  const settled = txs.txs.map((t) => t.status).join(",");
  const read = useCallback(async (): Promise<Record<string, bigint>> => {
    const next: Record<string, bigint> = {};
    for (const vault of vaults) {
      try {
        next[vault] = await lobbyBalanceAt(reader, vault, owner);
      } catch {
        // An unreadable vault shows no row until the next read.
      }
    }
    return next;
  }, [vaults, reader, owner]);
  useEffect(() => {
    let stopped = false;
    const refresh = async (): Promise<void> => {
      const next = await read();
      if (!stopped) setBalances(next);
    };
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [read, settled]);

  // A withdrawal is pending while its transaction waits for a block, however long. Before it has a hash it only waits for the wallet
  // prompt, and a prompt that never answers stops counting after a while (the cashier's rule), so it cannot lock the balance in.
  const onChain = txs.txs.some((t) => t.label === EARLIER_WITHDRAW_LABEL && t.status === "sent" && t.hash !== null && !t.unwatched);
  // A waiting one locks with or without this panel's own press, which a reload or a change of account and back loses. Its record does not
  // say which vault it is from, so it locks every earlier vault's Withdraw until it lands. One canceled or replaced in the wallet gets
  // no receipt: it no longer counts, however recent the press.
  const isPending = (vault: Address, since: number | undefined): boolean =>
    onChain || (since !== undefined && !txs.txs.some((t) => t.call === calls.current[vault] && t.unwatched) && requestBusy(since, Date.now()));

  async function withdraw(vault: Address, balance: bigint): Promise<void> {
    if (isPending(vault, inFlight.current[vault])) return;
    const since = Date.now();
    inFlight.current = { ...inFlight.current, [vault]: since };
    setStarted(inFlight.current);
    try {
      const call = withdrawCallAt(vault, balance);
      calls.current[vault] = call;
      await txs.run(EARLIER_WITHDRAW_LABEL, call);
      // Unlock only on a balance read after the receipt, or the old amount could be sent again.
      setBalances(await read());
    } finally {
      if (inFlight.current[vault] === since) {
        const { [vault]: _ended, ...rest } = inFlight.current;
        inFlight.current = rest;
        setStarted(rest);
      }
    }
  }

  const rereadBalances = async (): Promise<void> => setBalances(await read());

  const rows = vaults.map((vault, i) => ({ vault, i, balance: balances[vault] ?? 0n, pending: isPending(vault, started[vault]) })).filter((r) => r.balance > 0n);
  const vaultRows = rows.length === 0 ? null : (
    <div className={styles.balances} data-testid="earlier-vaults">
      {rows.map(({ vault, i, balance, pending }) => (
        <div key={vault} data-testid={`earlier-vault-row-${i}`}>
          <dt className="t-micro">Balance in an earlier vault</dt>
          <dd>
            <strong className="t-num" data-testid={`earlier-vault-balance-${i}`} title={exactLabel(balance)}>
              {balanceText(balance)}
            </strong>{" "}
            {unitName()}
          </dd>
          <dd className="t-small c-3">In the earlier vault {shortAddress(vault)}. Withdraw sends all of it to your wallet.</dd>
          {walletNote(balance) !== null ? <dd className="t-small c-2">{withWalletNote(balance)}</dd> : null}
          <button type="button" className="tp-btn small" onClick={() => void withdraw(vault, balance)} disabled={pending} aria-busy={pending} data-testid={`earlier-vault-withdraw-${i}`}>
            {pending ? (onChain ? "Waiting for the chain" : "Confirm in your wallet") : "Withdraw"}
          </button>
          {pending ? (
            <span className="t-small c-2" role="status" data-testid={`earlier-vault-pending-${i}`}>
              {" "}
              {started[vault] === undefined ? "A withdrawal from an earlier vault is pending." : `Pending: ${withWalletNote(balance)} to your wallet.`} It is not sent twice
              while it is pending.
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
  return (
    <>
      {vaultRows}
      {/* Keyed by the owner: rows kept through a failed read must never carry over to another account. */}
      <EarlierSeats key={owner} owner={owner} reader={reader} vaults={vaults} txs={txs} refreshMs={REFRESH_MS} onChanged={rereadBalances} />
    </>
  );
}
