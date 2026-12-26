"use client";

import type { HandResultView } from "@telcoinpoker/shared";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { ActionTracker } from "../../lib/table/actionLog";
import { dealCard, deckOffset, type RevealChain } from "../../lib/table/dealCard";
import { dur, motionMult, TIMES } from "../../lib/table/motion";
import { bettingClosed, runoutPlan, runoutStep } from "../../lib/table/runout";
import { holeDealt } from "../../lib/table/shownCards";
import { sound } from "../../lib/table/sound";

const BOARD_CARDS = '[data-testid="board"] .tp-card:not(.slot)';

/**
 * Every card comes from the dealer: the hole cards one at a time around the table, each board card out of the deck and then over, and
 * each hand shown at a seat turned from its backs. In an all-in run-out the cards wait face down, one after the other.
 * It runs before the browser paints, so no face is seen before its card has turned.
 */
export function useCardMotion(stageRef: RefObject<HTMLElement | null>, tracker: ActionTracker, result: HandResultView | null, mySeat: number | null, heroTurn: boolean, pan: (seat: number) => number): void {
  const state = tracker.last;
  const hand = state?.hand ?? null;
  const previous = useRef(state);
  const dealt = holeDealt(hand) ? hand!.handId : null;
  const seenDeal = useRef(dealt);
  const seenShown = useRef<{ handId: string | null; cards: Set<string> } | null>(null);
  /** Cards that still move or wait. A press on the felt finishes them. */
  const moving = useRef<Array<() => void>>([]);
  const waiting = useRef<Array<() => void>>([]);
  /** The board's cards open one after the other, also across streets. */
  const boardChain = useRef<RevealChain>({ gapMs: 0, last: null });

  const finish = (list: RefObject<Array<() => void>>): void => {
    list.current.forEach((done) => done());
    list.current = [];
  };

  // The hole cards, two rounds from the seat after the button; the player's own turn face up where they land.
  useLayoutEffect(() => {
    if (dealt === seenDeal.current) return;
    seenDeal.current = dealt;
    const stage = stageRef.current;
    if (dealt === null || stage === null || state === null || motionMult() <= 0) return;
    finish(moving);
    const deck = stage.querySelector('[data-testid="deck"]');
    const seats = state.rules.maxSeats;
    const first = (hand?.buttonSeat ?? 0) + 1;
    const order = state.seats.filter((s) => s.inHand).map((s) => s.seat).sort((a, b) => ((a - first + seats) % seats) - ((b - first + seats) % seats));
    let n = 0;
    for (const round of [0, 1]) {
      for (const seat of order) {
        const mine = seat === mySeat;
        const card = stage.querySelectorAll<HTMLElement>(mine ? '[data-testid="own-hole"] .tp-card' : `[data-testid="seat-${seat}-cards"] .tp-card`)[round];
        if (card === undefined) continue;
        const startMs = dur(n * TIMES.dealStagger);
        n += 1;
        moving.current.push(dealCard(card, { from: deckOffset(stage, deck, card), startMs, flyMs: dur(TIMES.dealFly), turnAtMs: mine ? startMs + dur(TIMES.dealFly) : null, turnMs: dur(TIMES.cardTurn), onLeave: () => sound.card(pan(seat)) }));
      }
    }
  }, [dealt]); // eslint-disable-line react-hooks/exhaustive-deps

  // The board, card by card.
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = state;
    const stage = stageRef.current;
    if (stage === null || before === null || !before.hand || hand === null || before.hand.handId !== hand.handId) return;
    const from = before.hand.board.length;
    const cards = Array.from(stage.querySelectorAll<HTMLElement>(BOARD_CARDS));
    const fresh = cards.slice(from, hand.board.length);
    if (fresh.length === 0) return;
    if (motionMult() <= 0) return fresh.forEach(() => sound.card(0));
    const deck = stage.querySelector('[data-testid="deck"]');
    const step = result?.handId === hand.handId ? null : runoutStep(before, state);
    const plan = step === null ? null : runoutPlan(step.from, step.to, step.tabled);
    boardChain.current.gapMs = dur(TIMES.boardStagger);
    fresh.forEach((card, k) => {
      const flyMs = dur(TIMES.dealFly);
      const turnAtMs = plan === null ? dur(k * TIMES.boardStagger) + flyMs : (plan.cards.find((c) => c.index === from + k)?.turnAt ?? 0);
      const startMs = plan === null ? turnAtMs - flyMs : turnAtMs - plan.sweatMs;
      (plan === null ? moving : waiting).current.push(dealCard(card, { from: deckOffset(stage, deck, card), startMs, flyMs, turnAtMs, turnMs: dur(TIMES.cardTurn), onTurn: () => sound.card(0), chain: boardChain.current }));
    });
  }, [tracker]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hands shown at the seats: tabled in an all-in, turned at the showdown, or shown by their player afterwards.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (stage === null) return;
    const open = Array.from(stage.querySelectorAll<HTMLElement>("[data-revealed-hand]"));
    const handId = open[0]?.dataset.revealedHand ?? null;
    const key = (card: HTMLElement): string => card.dataset.card ?? "";
    // What lies open when the page loads has been turned already.
    const joined = seenShown.current === null;
    if (seenShown.current === null || (handId !== null && seenShown.current.handId !== handId)) seenShown.current = { handId, cards: new Set() };
    const seen = seenShown.current.cards;
    const fresh = open.filter((card) => !seen.has(key(card)));
    fresh.forEach((card) => seen.add(key(card)));
    if (joined || motionMult() <= 0) return;
    const rows = [...new Set(fresh.map((card) => card.parentElement))];
    fresh.forEach((card) => {
      moving.current.push(dealCard(card, { from: null, startMs: 0, flyMs: 0, turnAtMs: dur(rows.indexOf(card.parentElement) * TIMES.tableStagger), turnMs: dur(TIMES.cardTurn), onTurn: () => sound.card(0) }));
    });
  }, [tracker, result]); // eslint-disable-line react-hooks/exhaustive-deps

  // A result, the player's own turn, or a press on the felt shows every waiting card at once (UI-DESIGN 5.8).
  useEffect(() => {
    if (heroTurn || !bettingClosed(state) || result?.handId === hand?.handId) finish(waiting);
    const stage = stageRef.current;
    const showAll = (): void => {
      finish(waiting);
      finish(moving);
    };
    stage?.addEventListener("pointerdown", showAll);
    return () => stage?.removeEventListener("pointerdown", showAll);
  }, [heroTurn, result, tracker, stageRef]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      finish(waiting);
      finish(moving);
    },
    [],
  );
}
