import type { PublicTableState } from "@telcoinpoker/shared";
import type { MotionMode } from "../../lib/table/motion";

/** How long each run-out card waits face down (UI-DESIGN 5.8 and 6; Cinematic from the prototype). */
export const SWEAT_MS: Record<MotionMode, number> = { off: 0, fast: 250, normal: 700, cinematic: 1100 };
export const RUNOUT_TURN_MS = 300;

/** True when the hand has an all-in and nobody left who could bet against anybody: the rest of the board runs out. */
export function bettingClosed(state: PublicTableState | null): boolean {
  if (!state?.hand || state.hand.turn !== null) return false;
  const live = state.seats.filter((s) => s.inHand && !s.folded);
  return live.length > 1 && live.some((s) => s.allIn) && live.filter((s) => !s.allIn).length <= 1;
}

/** Covers a board card with a back for `waitMs`, then turns it over. Returns a function that shows the card at once. */
export function sweatCard(card: HTMLElement, waitMs: number, turnMs: number, onTurn: () => void): () => void {
  const back = document.createElement("span");
  back.className = "tp-sweat-card";
  back.setAttribute("aria-hidden", "true");
  card.append(back);
  const turning = typeof card.animate === "function" ? card.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: turnMs, delay: waitMs, easing: "ease-in-out" }) : null;
  // The back goes at the middle of the turn, when the card is edge-on.
  const timers = [setTimeout(onTurn, waitMs), setTimeout(() => back.remove(), waitMs + turnMs / 2)];
  return () => {
    timers.forEach(clearTimeout);
    turning?.cancel();
    back.remove();
  };
}
