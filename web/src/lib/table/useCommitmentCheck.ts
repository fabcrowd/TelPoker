"use client";

import { useEffect, useState } from "react";
import type { ChainContext } from "./chain";
import { checkHoleCards, type CommitmentCheck } from "./commitment";
import type { OwnHole } from "./useTableSocket";

/** Waits between tries: the cards can arrive before the transaction with their commitment is readable on the chain. */
const RETRY_MS = [1500, 3000, 6000, 12_000] as const;

/** Compares my hole cards with the commitment on chain. Null while it is still trying; "unavailable" only after the last try. */
export function useCommitmentCheck(chain: ChainContext | null, hole: OwnHole | null): CommitmentCheck | null {
  const [commitment, setCommitment] = useState<CommitmentCheck | null>(null);
  useEffect(() => {
    setCommitment(null);
    if (!hole || !chain) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async (tries: number): Promise<void> => {
      const outcome = await checkHoleCards(chain, hole);
      if (!live) return;
      const wait = RETRY_MS[tries];
      if (outcome === "unavailable" && wait !== undefined) timer = setTimeout(() => void check(tries + 1), wait);
      else setCommitment(outcome);
    };
    void check(0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [hole, chain]);
  return commitment;
}
