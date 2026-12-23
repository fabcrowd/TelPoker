"use client";

import { useEffect, useRef } from "react";
import type { Hex } from "viem";
import { lobbyBalance, transactionNonce, wasReplaced, type CallData, type ChainContext } from "./chain";

export const CHECK_MS = 15_000;
/** The endpoint's nodes can disagree for a moment, so a replacement counts only when this many checks in a row show it. */
export const REPLACED_CHECKS = 2;

export interface TrackedWithdrawal {
  call: CallData;
  hash: Hex;
  /** The page stopped watching for the receipt without one. */
  unwatched: boolean;
}

interface Seen {
  nonce: number | null;
  replacedChecks: number;
}

/**
 * Finds withdrawals that will never get a receipt, so their amount can be sent again. One the page stopped watching ends with the next
 * successful read of the lobby balance: a drop means it left, no drop means it did not. One that was cancelled or replaced in the wallet
 * ends as soon as the owner's nonce has passed its own without a receipt; that needs its nonce, read while the node still knew it.
 */
export function useEndedWithdrawals(chain: ChainContext | null, withdrawals: readonly TrackedWithdrawal[], onEnded: (call: CallData) => void): void {
  const latest = useRef({ withdrawals, onEnded });
  latest.current = { withdrawals, onEnded };
  const seen = useRef(new Map<CallData, Seen>()).current;
  const waiting = withdrawals.length > 0;

  useEffect(() => {
    const owner = chain?.owner ?? null;
    if (!chain || owner === null || !waiting) return;
    let stopped = false;
    const ended = async ({ call, hash, unwatched }: TrackedWithdrawal): Promise<boolean> => {
      if (unwatched) {
        await lobbyBalance(chain, owner);
        return true;
      }
      const was = seen.get(call) ?? { nonce: null, replacedChecks: 0 };
      const nonce = was.nonce ?? (await transactionNonce(chain.reader, hash));
      const replaced = nonce !== null && (await wasReplaced(chain.reader, owner, hash, nonce));
      const replacedChecks = replaced ? was.replacedChecks + 1 : 0;
      seen.set(call, { nonce, replacedChecks });
      return replacedChecks >= REPLACED_CHECKS;
    };
    const check = (): void => {
      for (const w of latest.current.withdrawals) {
        // A read that failed settles nothing: the withdrawal stays pending until the next check.
        ended(w).then((done) => done && !stopped && latest.current.onEnded(w.call), () => undefined);
      }
    };
    check();
    const timer = setInterval(check, CHECK_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [chain, waiting, seen]);
}
