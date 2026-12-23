"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Hex } from "viem";
import type { Eip1193Provider } from "../wallet";
import type { CallData } from "./chain";
import { forgetPending, loadPending, rememberPending } from "./pendingStore";
import { sendAndTrack, TRACK_MS, watchReceipt, type TxOutcome, type TxRecord } from "./tx";
import { offerNetworkUpdate } from "./readClient";
import { targetProblem, type ViewProbes } from "./txGuard";

export interface TxList {
  txs: TxRecord[];
  /** Sends a wallet transaction, tracking it in the list. Resolves true when it was included. */
  run: (label: string, call: CallData) => Promise<boolean>;
  /** The same, but says how it ended (included, rejected, failed or unknown: no receipt yet). */
  runOutcome: (label: string, call: CallData) => Promise<TxOutcome>;
}

// Named defaults: a new function or object on every render would change the returned list on every render.
const NO_SWITCH = async (): Promise<boolean> => true;
const NO_PROBES: ViewProbes = {};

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

  useEffect(() => {
    if (!remember || !provider || !account || expectedChainId === null) return;
    const found = loadPending(expectedChainId, account, TRACK_MS)
      .filter((t) => !watched.current.has(t.hash))
      .map((t) => ({ ...t, id: nextId.current++ }));
    if (found.length === 0) return;
    setTxs((list) => [...list, ...found.map(({ id, label, hash }): TxRecord => ({ id, label, hash, status: "sent", message: null }))]);
    for (const { id, hash, sentAt } of found) {
      watched.current.add(hash);
      void watchReceipt(
        hash,
        (update) => setTxs((list) => list.map((t) => (t.id === id ? { ...t, ...update } : t))),
        undefined,
        { request: (read) => (readerRef.current ?? provider).request(read) },
        Date.now() - sentAt,
      ).then(() => {
        forgetPending(expectedChainId, account, hash);
        settledRef.current();
      });
    }
  }, [remember, provider, account, expectedChainId]);

  const runOutcome = useCallback(
    async (label: string, call: CallData): Promise<TxOutcome> => {
      if (!provider || !account) return "failed";
      // The wallet must be on the table chain before it is asked to sign anything.
      if (!(await ensureChain())) return "failed";
      const id = nextId.current++;
      const problem = await targetProblem(provider, expectedChainId, call.to, probes, readerRef.current, expectedChainId === null ? null : () => offerNetworkUpdate(provider, expectedChainId));
      if (problem !== null) {
        setTxs((list) => [{ id, label, hash: null, status: "failed", message: problem }, ...list]);
        return "failed";
      }
      setTxs((list) => [{ id, label, hash: null, status: "sent", message: null, call }, ...list]);
      const keptOn = remember ? expectedChainId : null;
      let sent: Hex | null = null;
      const outcome = await sendAndTrack(
        provider,
        account,
        call,
        (update) => {
          if (update.hash !== null && update.status === "sent") {
            sent = update.hash;
            watched.current.add(sent);
            if (keptOn !== null) rememberPending({ hash: sent, label, chainId: keptOn, account: account.toLowerCase(), sentAt: Date.now() });
          }
          setTxs((list) => list.map((t) => (t.id === id ? { ...t, ...update } : t)));
        },
        undefined,
        { request: (read) => (readerRef.current ?? provider).request(read) },
      );
      // Settled, or given up on after the full tracking time: either way there is nothing left to restore.
      if (keptOn !== null && sent !== null) forgetPending(keptOn, account, sent);
      onSettled();
      return outcome;
    },
    [provider, account, onSettled, ensureChain, expectedChainId, probes, remember],
  );

  const run = useCallback(async (label: string, call: CallData): Promise<boolean> => (await runOutcome(label, call)) === "included", [runOutcome]);

  return useMemo(() => ({ txs, run, runOutcome }), [txs, run, runOutcome]);
}
