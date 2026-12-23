"use client";

import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { motionMult } from "./motion";
import { readPots } from "./serverFields";
import type { OwnHole } from "./useTableSocket";
import { isTyping } from "./typing";

// The result sequence's length, from the prototype's choreography: reveals and the winner chips, one 1040 ms step per further pot, then time to read.
const RESULT_BASE_MS = 1700;
const POT_STEP_MS = 1040;
const READ_MS = 1500;

/** How long the finished hand stays on the felt before the next hand's picture replaces it. The motion setting scales the animation only: the time to read stays the same, also with motion off. */
export function holdMs(result: HandResultView): number {
  if (result.voided) return 0;
  const pots = readPots(result)?.length ?? 1;
  return Math.round((RESULT_BASE_MS + (pots - 1) * POT_STEP_MS) * motionMult()) + READ_MS;
}

export interface Held {
  state: PublicTableState | null;
  hole: OwnHole | null;
  /** True while a finished hand is being held on the felt. */
  holding: boolean;
}

/**
 * Holds the picture of a hand that has just finished while its result sequence plays, then applies the latest state that arrived meanwhile.
 * It ends at once when `releaseNow` is true (the raw state has my turn). Only the picture waits: the raw state, the player's hole cards and seed requests are used by the caller at once. A click or key press skips the hold.
 * The newest state is always kept; older ones that arrived during the hold are dropped because each state is a full snapshot.
 */
export function useHeldTable(state: PublicTableState | null, hole: OwnHole | null, result: HandResultView | null, hold: (r: HandResultView) => number = holdMs, releaseNow = false): Held {
  const [shown, setShown] = useState<{ state: PublicTableState | null; hole: OwnHole | null }>({ state, hole });
  const [holding, setHolding] = useState(false);
  const latest = useRef({ state, hole });
  latest.current = { state, hole };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const holdingRef = useRef(false);

  const release = useCallback((): void => {
    clearTimeout(timer.current);
    holdingRef.current = false;
    setHolding(false);
    setShown(latest.current);
  }, []);

  useEffect(() => {
    if (holdingRef.current) return;
    const current = shown.state?.hand ?? null;
    const next = state?.hand ?? null;
    const finished = current !== null && (next === null || next.handId !== current.handId) && result !== null && result.handId === current.handId;
    if (finished && !releaseNow) {
      const ms = hold(result);
      if (ms > 0) {
        holdingRef.current = true;
        setHolding(true);
        timer.current = setTimeout(release, ms);
        return;
      }
    }
    setShown((prev) => (prev.state === state && prev.hole === hole ? prev : { state, hole }));
  }, [state, hole, result, releaseNow]); // eslint-disable-line react-hooks/exhaustive-deps

  // My turn always wins over the picture: the hold never eats into my action clock.
  useEffect(() => {
    if (releaseNow && holdingRef.current) release();
  }, [releaseNow, release]);

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (!holding) return;
    // Using the chat never cuts a result short (UI-DESIGN 5.8).
    const onInput = (event: Event): void => {
      if (!isTyping(event.target)) release();
    };
    window.addEventListener("pointerdown", onInput);
    window.addEventListener("keydown", onInput);
    return () => {
      window.removeEventListener("pointerdown", onInput);
      window.removeEventListener("keydown", onInput);
    };
  }, [holding, release]);

  return { state: shown.state, hole: shown.hole, holding };
}
