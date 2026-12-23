"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type { Eip1193Provider } from "../wallet";
import type { CallData } from "./chain";
import { sendAndTrack, type TxOutcome, type TxRecord } from "./tx";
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
): TxList {
  const [txs, setTxs] = useState<TxRecord[]>([]);
  const nextId = useRef(1);
  // A receipt can take minutes and the read client can change meanwhile (readClient.ts settles on one after the page loads), so each read asks the newest.
  const readerRef = useRef(reader);
  readerRef.current = reader;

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
      const outcome = await sendAndTrack(
        provider,
        account,
        call,
        (update) => setTxs((list) => list.map((t) => (t.id === id ? { ...t, ...update } : t))),
        undefined,
        { request: (read) => (readerRef.current ?? provider).request(read) },
      );
      onSettled();
      return outcome;
    },
    [provider, account, onSettled, ensureChain, expectedChainId, probes],
  );

  const run = useCallback(async (label: string, call: CallData): Promise<boolean> => (await runOutcome(label, call)) === "included", [runOutcome]);

  return useMemo(() => ({ txs, run, runOutcome }), [txs, run, runOutcome]);
}
