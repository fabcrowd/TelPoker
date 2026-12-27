"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Address, Hex } from "viem";
import type { Eip1193Provider } from "../wallet";
import type { CallData } from "./chain";
import { forgetPending, loadPending, rememberNonce, rememberPending } from "./pendingStore";
import { countOf, gasLimitFor, isMoneyIn, isWatchedExit, MAYBE_OPEN_TEXT, OPEN_SENT_TEXT, sendAndTrack, STILL_OPEN_TEXT, TRACK_MS, watchReceipt, type TxOutcome, type TxRecord } from "./tx";
import { isRemoteProvider } from "../remoteWallet";
import { isOpenSendLive, OPEN_SEND_MS, readOpenSend, releaseOpenSend, takeOpenSend, updateOpenSend, watchOpenSends, type OpenSend } from "../walletWait";
import { networkForChain, offerNetworkUpdate } from "./readClient";
import { balancesSeen, targetProblem, type BalancesSeen, type ViewProbes } from "./txGuard";
import { walletRefusedMessage } from "./funds";
import { GAS_MARGIN_WEI } from "../onboarding/steps";

export interface TxList {
  txs: TxRecord[];
  /** Sends a wallet transaction, tracking it in the list. Resolves true when it was included. */
  run: (label: string, call: CallData) => Promise<boolean>;
  /** The same, but says how it ended (included, rejected, failed or unknown: no receipt yet). A withdrawal gives its amount, which is kept with it. */
  runOutcome: (label: string, call: CallData, amount?: bigint) => Promise<TxOutcome>;
}

// Named defaults: a new function or object on every render would change the returned list on every render.
const NO_SWITCH = async (): Promise<boolean> => true;
const NO_PROBES: ViewProbes = {};
/** How often the nonce is read while a lock is live. */
const OPEN_POLL_MS = 3000;

export function useTxList(
  provider: Eip1193Provider | null,
  account: string | null,
  onSettled: () => void,
  ensureChain: () => Promise<boolean> = NO_SWITCH,
  /** The table's chain id; every transaction is checked against it and against the target's code before it is sent. */
  expectedChainId: number | null = null,
  probes: ViewProbes = NO_PROBES,
  /** The page's read client (`ChainContext.reader`): receipts are read through it, and it vouches for the contract when the wallet's node cannot. Without one they are read through the wallet. */
  reader: Eip1193Provider | null = null,
  /** Keep sent transactions across a reload. Only for the page's own list: a second list would restore, and show, the same ones. */
  remember = false,
): TxList {
  const [txs, setTxs] = useState<TxRecord[]>([]);
  const nextId = useRef(1);
  // A receipt can take minutes and the read client can change meanwhile (readClient.ts settles on one after the page loads), so each read asks the newest.
  const readerRef = useRef(reader);
  readerRef.current = reader;
  // The hashes this page already watches, so that none is restored beside itself.
  const watched = useRef(new Set<Hex>());
  const settledRef = useRef(onSettled);
  settledRef.current = onSettled;
  // The lock on money in over the app connection (walletWait.ts): read afresh on every change, this tab's or another's.
  const [, setLockChanges] = useState(0);
  const changed = useCallback(() => setLockChanges((n) => n + 1), []);
  useEffect(() => watchOpenSends(changed), [changed]);
  const lock = remember && account !== null && expectedChainId !== null ? readOpenSend(expectedChainId, account) : null;
  const live = isOpenSendLive(lock);
  useEffect(() => {
    if (lock === null || !live) return;
    const timer = setTimeout(changed, lock.since + OPEN_SEND_MS - Date.now());
    return () => clearTimeout(timer);
  }, [lock?.id, live, changed]);
  // A nonce that rises says that something was sent: the balances are read again and the words change. The lock stays.
  useEffect(() => {
    if (lock === null || !live || lock.sent || lock.nonce === null || !provider || !account || expectedChainId === null) return;
    const timer = setInterval(() => {
      void countOf({ request: (read) => (readerRef.current ?? provider).request(read) }, account, "latest").then((count) => {
        if (count === null || count <= lock.nonce!) return;
        updateOpenSend(expectedChainId, account, lock.id, { sent: true });
        settledRef.current();
      });
    }, OPEN_POLL_MS);
    return () => clearInterval(timer);
  }, [lock?.id, lock?.nonce, lock?.sent, live, provider, account, expectedChainId]);
  /** The row of a lock whose send this page does not hold: after a reload, or from another tab. */
  const lockRows = useRef(new Map<string, number>());

  useEffect(() => {
    if (!remember || !provider || !account || expectedChainId === null) return;
    const found = loadPending(expectedChainId, account, TRACK_MS)
      .filter((t) => !watched.current.has(t.hash))
      .map((t) => ({ ...t, id: nextId.current++ }));
    if (found.length === 0) return;
    setTxs((list) => [
      ...list,
      ...found.map(({ id, label, hash, sentAt, amount }): TxRecord => ({ id, label, hash, sentAt, status: "sent", message: null, account: account.toLowerCase(), ...(amount === undefined ? {} : { amount: BigInt(amount) }) })),
    ]);
    for (const { id, label, hash, sentAt, nonce } of found) {
      watched.current.add(hash);
      void watchReceipt(
        hash,
        (update) => {
          // Unwatched means replaced, or the end of the watch: forgotten now, so that the next reload does not lock again.
          if (update.unwatched) forgetPending(expectedChainId, account, hash);
          setTxs((list) => list.map((t) => (t.id === id ? { ...t, ...update } : t)));
        },
        undefined,
        { request: (read) => (readerRef.current ?? provider).request(read) },
        Date.now() - sentAt,
        isMoneyIn(label) || isWatchedExit(label)
          ? { owner: account as Address, nonce: nonce ?? null, onNonce: (n) => rememberNonce(expectedChainId, account, hash, n), wallet: provider, keepWatching: !isMoneyIn(label) }
          : undefined,
      ).then(() => {
        forgetPending(expectedChainId, account, hash);
        settledRef.current();
      });
    }
  }, [remember, provider, account, expectedChainId]);

  const runOutcome = useCallback(
    async (label: string, call: CallData, amount?: bigint): Promise<TxOutcome> => {
      if (!provider || !account) return "failed";
      // Money in while a request is open in the MetaMask app is not sent, from any tab. Read at the press, not at the last render.
      let held: OpenSend | null = null;
      if (isMoneyIn(label) && expectedChainId !== null) {
        const remote = isRemoteProvider(provider);
        if (remote) held = await takeOpenSend(expectedChainId, account, label);
        if (remote ? held === null : isOpenSendLive(readOpenSend(expectedChainId, account))) {
          changed();
          return "failed";
        }
      }
      const release = (): void => {
        if (held !== null) releaseOpenSend(expectedChainId!, account, held.id);
      };
      // The wallet must be on the table chain before it is asked to sign anything.
      if (!(await ensureChain())) {
        release();
        return "failed";
      }
      const id = nextId.current++;
      const from = account.toLowerCase();
      // Money in only: a wallet app can read another balance than the chain holds, and refuse the send for lack of a fee.
      const balances: { asked: Promise<BalancesSeen> | null } = { asked: null };
      const { value } = call;
      const balanceReader = readerRef.current !== provider ? readerRef.current : null;
      const walletShort =
        value !== undefined && value > 0n && balanceReader !== null
          ? () => {
              balances.asked = balancesSeen(provider, balanceReader, account, value + GAS_MARGIN_WEI);
              return balances.asked.then((seen) => seen.shown !== null && seen.wallet !== "enough");
            }
          : null;
      const problem = await targetProblem(provider, expectedChainId, call.to, probes, readerRef.current, expectedChainId === null ? null : () => offerNetworkUpdate(provider, expectedChainId), walletShort);
      if (problem !== null) {
        release();
        setTxs((list) => [{ id, label, hash: null, status: "failed", message: problem, account: from }, ...list]);
        return "failed";
      }
      setTxs((list) => [{ id, label, hash: null, status: "sent", message: null, call, account: from, amount, ...(held === null ? {} : { lockId: held.id }) }, ...list]);
      const keptOn = remember ? expectedChainId : null;
      let sent: Hex | null = null;
      // Only the public read client is asked: the wallet's own estimate is what can fail, and it is the reader when there is no public one.
      const publicReader = readerRef.current !== provider ? readerRef.current : null;
      const gas = call.gas === undefined && publicReader !== null ? await gasLimitFor(publicReader, account, call) : null;
      if (held !== null) {
        const nonce = await countOf({ request: (read) => (readerRef.current ?? provider).request(read) }, account, "pending");
        updateOpenSend(expectedChainId!, account, held.id, { nonce });
      }
      const seen = await balances.asked;
      const networkName = (expectedChainId === null ? null : networkForChain(expectedChainId)?.chainName) ?? "the table network";
      const outcome = await sendAndTrack(
        provider,
        account,
        // The list above keeps the caller's own object: senders find their record by it.
        gas === null ? call : { ...call, gas },
        (update) => {
          // Once only: a later report must not store again what was forgotten.
          if (update.hash !== null && update.status === "sent" && sent === null) {
            sent = update.hash;
            watched.current.add(sent);
            if (keptOn !== null) rememberPending({ hash: sent, label, chainId: keptOn, account: from, sentAt: Date.now(), amount: amount?.toString() });
            release();
          }
          // Refused, or failed before the wallet showed it. A failure that leaves the outcome unknown reports "sent" and keeps the lock.
          if (update.status === "failed") release();
          if (update.unwatched && keptOn !== null && sent !== null) forgetPending(keptOn, account, sent);
          setTxs((list) => list.map((t) => (t.id === id ? { ...t, ...update } : t)));
        },
        undefined,
        { request: (read) => (readerRef.current ?? provider).request(read) },
        isMoneyIn(label) || isWatchedExit(label)
          ? (nonce) => {
              if (keptOn !== null && sent !== null) rememberNonce(keptOn, account, sent, nonce);
            }
          : undefined,
        !isMoneyIn(label),
        seen !== null && seen.shown !== null ? walletRefusedMessage(seen.shown, seen.wallet, networkName) : undefined,
      );
      // Settled, or given up on after the full tracking time: either way there is nothing left to restore.
      if (keptOn !== null && sent !== null) forgetPending(keptOn, account, sent);
      // The latest callback: the one from the send may belong to an account the page has since left.
      settledRef.current();
      return outcome;
    },
    [provider, account, ensureChain, expectedChainId, probes, remember, changed],
  );

  const run = useCallback(async (label: string, call: CallData): Promise<boolean> => (await runOutcome(label, call)) === "included", [runOutcome]);

  // The wallet may move to another account on the same page: its list holds none of the earlier one's, which stay here for its return.
  const own = account?.toLowerCase();
  const lockState = lock === null ? "" : `${lock.id}|${live}|${lock.sent === true}`;
  const shown = useMemo(() => {
    const mine = txs.filter((t) => t.account === own);
    if (lock === null || own === undefined) return mine;
    // The lock stands as the one row of its send, ahead of the rest, so the cashier holds its buttons by it.
    let rowId = mine.find((t) => t.lockId === lock.id)?.id ?? lockRows.current.get(lock.id);
    if (rowId === undefined) lockRows.current.set(lock.id, (rowId = nextId.current++));
    const message = lock.sent ? OPEN_SENT_TEXT : live ? STILL_OPEN_TEXT : MAYBE_OPEN_TEXT;
    const row: TxRecord = { id: rowId, label: lock.label, hash: null, status: "sent", message, open: live, account: own };
    return [row, ...mine.filter((t) => t.lockId !== lock.id)];
  }, [txs, own, lockState]);

  return useMemo(() => ({ txs: shown, run, runOutcome }), [shown, run, runOutcome]);
}
