"use client";

import type { HandResultView } from "@telcoinpoker/shared";
import { useEffect, useRef, type RefObject } from "react";
import type { ActionTracker } from "../../lib/table/actionLog";
import type { Point as LayoutPoint } from "../../lib/table/layout";
import { EASE, fly, flipIn, motionMult, setMotionMode, TIMES, type Point } from "../../lib/table/motion";
import type { TableSettings } from "../../lib/table/settings";
import { sound } from "../../lib/table/sound";
import { parseWeiString } from "@telcoinpoker/shared";
import { readPots } from "../../lib/table/serverFields";
import { inBigBlinds, isBigPot, payoutChips } from "../../lib/table/chipScale";
import { turnDeadlineMs } from "../../lib/table/fee";
import { bettingClosed, RUNOUT_TURN_MS, SWEAT_MS, sweatCard } from "./runout";

export const POT_STEP_MS = 1040;

export interface ChoreoGeometry {
  seat: (seat: number) => LayoutPoint;
  bet: (seat: number) => LayoutPoint;
  pot: LayoutPoint;
  deck: LayoutPoint;
}

const pt = (p: LayoutPoint): Point => ({ x: p[0], y: p[1] });

const TICK_SECONDS = [5, 4, 3, 2, 1] as const;

/** Where a seat's sound comes from, -1 (left) to 1 (right). The pot marks the middle of the stage; the player's own seat is always the centre. */
const panOf = (g: ChoreoGeometry, seat: number, mySeat: number | null): number => (seat === mySeat || g.pot[0] === 0 ? 0 : (g.seat(seat)[0] - g.pot[0]) / g.pot[0]);

/** One chip in flight: it sits at `to` and travels from `from`, then goes away. It never carries a card, so it never touches the privacy rule. */
function chipFlight(stage: HTMLElement, from: LayoutPoint, to: LayoutPoint, ms: number, delay = 0): void {
  if (motionMult() <= 0) return;
  const el = document.createElement("div");
  el.className = "tp-flight-chip";
  el.setAttribute("aria-hidden", "true");
  el.style.left = `${to[0]}px`;
  el.style.top = `${to[1]}px`;
  stage.append(el);
  void fly(el, pt(from), pt(to), { ms, delay, arc: TIMES.arc, ease: EASE.inOut }).then(() => el.remove());
}

const CHIP_SPREAD_PX = 9;

/** A small pile travels from the pot to a winner: a few chips one after another, landing side by side. */
function pileFlight(stage: HTMLElement, from: LayoutPoint, to: LayoutPoint, chips: number, delay: number): void {
  for (let i = 0; i < chips; i++) {
    const dx = (i - (chips - 1) / 2) * CHIP_SPREAD_PX;
    chipFlight(stage, [from[0] + dx, from[1]], [to[0] + dx, to[1]], TIMES.payoutFly, delay + i * TIMES.payoutStagger);
  }
}

/** The two cards of a folding seat leave for the deck and fade (prototype muck). */
function muck(stage: HTMLElement, from: LayoutPoint, deck: LayoutPoint): void {
  if (motionMult() <= 0) return;
  for (let i = 0; i < 2; i++) {
    const el = document.createElement("div");
    el.className = "tp-flight-card";
    el.setAttribute("aria-hidden", "true");
    el.style.left = `${from[0] + i * 8}px`;
    el.style.top = `${from[1]}px`;
    stage.append(el);
    if (typeof el.animate !== "function") {
      el.remove();
      continue;
    }
    const dx = deck[0] - from[0];
    const dy = deck[1] - from[1];
    const a = el.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) rotate(24deg) scale(0.7)`, opacity: 0 }], { duration: 200 * motionMult(), easing: EASE.inOut, fill: "forwards" });
    void a.finished.then(() => el.remove(), () => el.remove());
  }
}

/**
 * Plays the prototype's choreography for what the confirmed table state just showed (docs/design/prototype/anim.mjs):
 * chips from a seat to its bet spot, the bets into the pot when a street ends, the pot to the winners, the board turning over,
 * and the receipt's cards turning over. Nothing runs ahead of the chain: it reacts to states, never to clicks.
 */
export function useChoreo(stageRef: RefObject<HTMLElement | null>, tracker: ActionTracker, result: HandResultView | null, mySeat: number | null, heroTurn: boolean, settings: TableSettings, geo: ChoreoGeometry, bigBlind: bigint): void {
  const geoRef = useRef(geo);
  geoRef.current = geo;
  const blindRef = useRef(bigBlind);
  blindRef.current = bigBlind;
  const seenBatch = useRef(tracker.batch);
  const seenResult = useRef<string | null>(result?.handId ?? null);
  // The run-out cards still face down, and when the last of them will have turned.
  const sweat = useRef<{ finish: Array<() => void>; until: number }>({ finish: [], until: 0 });
  const audible = settings.sound && !settings.muted;

  useEffect(() => {
    setMotionMode(settings.motion);
    sound.setEnabled(audible);
    if (!audible) return;
    // Every press may start the sound: a browser can refuse the first one.
    const start = (): void => sound.init();
    window.addEventListener("pointerdown", start);
    window.addEventListener("keydown", start);
    // Sound was just switched on by a press, so it can start now; after a page load it waits for the first press.
    if (navigator.userActivation?.hasBeenActive) sound.init();
    return () => {
      window.removeEventListener("pointerdown", start);
      window.removeEventListener("keydown", start);
    };
  }, [settings.motion, audible]);

  useEffect(() => {
    if (tracker.batch <= 1 || tracker.batch === seenBatch.current) {
      seenBatch.current = tracker.batch;
      return;
    }
    seenBatch.current = tracker.batch;
    const stage = stageRef.current;
    const g = geoRef.current;
    const wait = SWEAT_MS[settings.motion];
    // The wait is only a picture over cards that are already there, and never when it could sit over the player's turn or a result.
    const runout = motionMult() > 0 && wait > 0 && !heroTurn && bettingClosed(tracker.last) && result?.handId !== tracker.last?.hand?.handId;
    for (const entry of tracker.fresh) {
      if (entry.type === "action") {
        const { kind, added } = entry.tag;
        const pan = panOf(g, entry.seat, mySeat);
        if (kind === "fold") {
          sound.fold(pan);
          if (stage) muck(stage, g.seat(entry.seat), g.deck);
        }
        else if (kind === "check") sound.check(pan);
        else if (added !== undefined) {
          if (stage) chipFlight(stage, g.seat(entry.seat), g.bet(entry.seat), TIMES.actionFly);
          sound.chips(inBigBlinds(added, blindRef.current), pan);
        }
      } else if (entry.type === "street" && (runout || tracker.prevBets.length > 0)) {
        if (tracker.prevBets.length > 0) {
          tracker.prevBets.forEach((b, n) => {
            if (stage) chipFlight(stage, g.bet(b.seat), g.pot, TIMES.streetEnd, n * TIMES.streetEndStagger);
          });
          sound.chips(2, 0);
        }
        const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="board"] .tp-card:not(.slot)'));
        const count = entry.street === 1 ? 3 : 1;
        if (runout) {
          // One wait per street, and a street never starts before the one ahead of it has turned.
          const turnMs = RUNOUT_TURN_MS * motionMult();
          const gap = TIMES.boardStagger * motionMult();
          const now = Date.now();
          const at = Math.max(0, sweat.current.until - now) + wait;
          const first = entry.street === 1 ? 0 : entry.street + 1;
          cards.slice(first, first + count).forEach((el, k) => sweat.current.finish.push(sweatCard(el, at + k * gap, turnMs, () => sound.card(0))));
          sweat.current.until = now + at + (count - 1) * gap + turnMs;
          continue;
        }
        cards.slice(-count).forEach((el, k) => {
          sound.card(0);
          void flipIn(el, TIMES.boardFlip, k * TIMES.boardStagger);
        });
      }
    }
  }, [tracker, stageRef]); // eslint-disable-line react-hooks/exhaustive-deps

  // A result, the player's own turn, or a press on the felt shows every waiting card at once (UI-DESIGN 5.8).
  useEffect(() => {
    const showAll = (): void => {
      sweat.current.finish.forEach((finish) => finish());
      sweat.current = { finish: [], until: 0 };
    };
    if (heroTurn || !bettingClosed(tracker.last) || result?.handId === tracker.last?.hand?.handId) showAll();
    const stage = stageRef.current;
    stage?.addEventListener("pointerdown", showAll);
    return () => stage?.removeEventListener("pointerdown", showAll);
  }, [heroTurn, result, tracker, stageRef]);
  useEffect(() => () => sweat.current.finish.forEach((finish) => finish()), []);

  useEffect(() => {
    const id = result?.handId ?? null;
    if (id === seenResult.current) return;
    seenResult.current = id;
    if (!result || result.voided) return;
    const stage = stageRef.current;
    const g = geoRef.current;
    const winners = result.seats.filter((s) => parseWeiString(s.payout) > 0n);
    const pots = readPots(result);
    const bb = blindRef.current;
    const big = isBigPot(result.seats.reduce((a, s) => a + parseWeiString(s.payout), 0n), bb);
    if (pots !== null && pots.length > 1) {
      // The contract settles one pot at a time: chips fly for a pot, its line appears, the next pot follows.
      pots.forEach((pot, k) => {
        const at = k * POT_STEP_MS * motionMult();
        setTimeout(() => {
          pot.winners.forEach((w, n) => {
            if (stage) pileFlight(stage, g.pot, g.seat(w.seat), payoutChips(parseWeiString(w.amount), bb), n * TIMES.payoutStagger);
          });
          sound.pot(big, 0);
        }, at);
      });
    } else {
      winners.forEach((w, n) => {
        if (stage) pileFlight(stage, g.pot, g.seat(w.seat), payoutChips(parseWeiString(w.payout), bb), n * TIMES.payoutStagger);
      });
      sound.pot(big, 0);
    }
    if (mySeat !== null && winners.some((w) => w.seat === mySeat)) sound.win();
    document.querySelectorAll<HTMLElement>('[data-testid="result-panel"] .tp-card').forEach((el, k) => void flipIn(el, TIMES.flip, k * 60));
  }, [result, mySeat, stageRef]);

  const wasTurn = useRef(false);
  useEffect(() => {
    if (heroTurn && !wasTurn.current) sound.turn();
    wasTurn.current = heroTurn;
  }, [heroTurn]);

  const turn = tracker.last?.hand?.turn ?? null;
  const heroDeadline = heroTurn && turn !== null ? turnDeadlineMs(turn) : null;
  useEffect(() => {
    if (heroDeadline === null) return;
    const left = heroDeadline - Date.now();
    const timers = TICK_SECONDS.filter((s) => left >= s * 1000).map((s) => setTimeout(() => sound.tick(), left - s * 1000));
    return () => timers.forEach(clearTimeout);
  }, [heroDeadline]);
}
