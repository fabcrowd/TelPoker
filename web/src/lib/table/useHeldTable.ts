"use client";

import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { motionMult } from "./motion";
import { readPots } from "./serverFields";
import type { OwnHole } from "./useTableSocket";
import { runoutMs } from "./runout";
import { isTyping } from "./typing";

// The result sequence's length, from the prototype's choreography: reveals and the winner chips, one 1040 ms step per further pot, then time to read.
const RESULT_BASE_MS = 1700;
const POT_STEP_MS = 1040;
const READ_MS = 1500;
/** The hold while the player may still show or muck. */
export const CHOICE_HOLD_MS = 7000;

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
  /** True while the last cards of an all-in hand are still turning over: the hand's result, if it is there already, must wait. */
  runout: boolean;
}

/** Pressing a control in here (Show, Muck) belongs to the finished hand and does not end it. */
const KEEPS_RESULT = "[data-keeps-result]";

/**
 * Holds the picture of a hand that has just finished while its result sequence plays, then applies the latest state that arrived meanwhile.
 * It ends at once when `releaseNow` is true (the raw state has my turn). Only the picture waits: the raw state, the player's hole cards and seed requests are used by the caller at once. A click or key press skips the hold.
 * The cards of an all-in run-out are played the same way first, and nothing newer shows until the last one has turned; a press on the felt ends that.
 * The newest state is always kept; older ones that arrived during the hold are dropped because each state is a full snapshot.
 */
export function useHeldTable(state: PublicTableState | null, hole: OwnHole | null, result: HandResultView | null, hold: (r: HandResultView) => number = holdMs, releaseNow = false, choosing = false): Held {
  const [shown, setShown] = useState<{ state: PublicTableState | null; hole: OwnHole | null }>({ state, hole });
  const [holding, setHolding] = useState(false);
  const [runout, setRunout] = useState(false);
  const latest = useRef({ state, hole });
  latest.current = { state, hole };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const holdingRef = useRef(false);
  // When the current hold began and its usual length; an open choice stretches it.
  const heldFor = useRef({ since: 0, ms: 0 });

  // The effect below runs again when this turns false, and shows what came in meanwhile.
  const endRunout = useCallback((): void => {
    clearTimeout(timer.current);
    setRunout(false);
  }, []);

  const release = useCallback((): void => {
    clearTimeout(timer.current);
    holdingRef.current = false;
    setHolding(false);
    setShown(latest.current);
  }, []);

  useEffect(() => {
    if (holdingRef.current || (runout && !releaseNow)) return;
    const current = shown.state?.hand ?? null;
    const next = state?.hand ?? null;
    const finished = current !== null && (next === null || next.handId !== current.handId) && result !== null && result.handId === current.handId;
    if (finished && !releaseNow) {
      const ms = hold(result);
      if (ms > 0) {
        holdingRef.current = true;
        setHolding(true);
        heldFor.current = { since: Date.now(), ms };
        return;
      }
    }
    const playing = releaseNow || shown.state === state ? 0 : runoutMs(shown.state, state);
    if (playing > 0) {
      setRunout(true);
      timer.current = setTimeout(endRunout, playing);
    }
    setShown((prev) => (prev.state === state && prev.hole === hole ? prev : { state, hole }));
  }, [state, hole, result, releaseNow, runout]); // eslint-disable-line react-hooks/exhaustive-deps

  // The hold's own timer. It is set again once I have chosen, and then ends the hold at its usual length, or at once if that has passed.
  useEffect(() => {
    if (!holding) return;
    const { since, ms } = heldFor.current;
    const total = choosing ? Math.max(ms, CHOICE_HOLD_MS) : ms;
    const end = setTimeout(release, Math.max(0, since + total - Date.now()));
    return () => clearTimeout(end);
  }, [holding, choosing, release]);

  // My turn always wins over the picture: the hold never eats into my action clock.
  useEffect(() => {
    if (!releaseNow) return;
    if (holdingRef.current) release();
    endRunout();
  }, [releaseNow, release, endRunout]);

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (!holding) return;
    // Using the chat never cuts a result short (UI-DESIGN 5.8).
    const onInput = (event: Event): void => {
      if (isTyping(event.target) || (event.target instanceof Element && event.target.closest(KEEPS_RESULT) !== null)) return;
      release();
    };
    window.addEventListener("pointerdown", onInput);
    window.addEventListener("keydown", onInput);
    return () => {
      window.removeEventListener("pointerdown", onInput);
      window.removeEventListener("keydown", onInput);
    };
  }, [holding, release]);

  useEffect(() => {
    if (!runout) return;
    const onPress = (event: Event): void => {
      if (event.target instanceof Element && event.target.closest('[data-testid="stage"]') !== null) endRunout();
    };
    window.addEventListener("pointerdown", onPress);
    return () => window.removeEventListener("pointerdown", onPress);
  }, [runout, endRunout]);

  return { state: shown.state, hole: shown.hole, holding, runout };
}
