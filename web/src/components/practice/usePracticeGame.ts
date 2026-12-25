"use client";

import { ADIRI_PRESET_ENV } from "@telcoinpoker/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { botActs, frame, heroActs, newPractice, startHand, type PracticeState } from "../../lib/practice";
import { emptyTracker, trackState, type ActionTracker } from "../../lib/table/actionLog";
import { setDisplayChain, showsChips } from "../../lib/unit";

interface Session {
  game: PracticeState;
  /** What the table's log, seat tags and motion are derived from, as on a real table. */
  tracker: ActionTracker;
}

const step = (session: Session, game: PracticeState): Session =>
  game === session.game ? session : { game, tracker: trackState(session.tracker, frame(game).table) };

/** The number in `?seed=`, so that a test can name its cards; otherwise a new one on every visit. */
function visitSeed(search: string): number {
  const asked = new URLSearchParams(search).get("seed");
  if (asked !== null && /^\d+$/.test(asked)) return Number(asked) >>> 0;
  return crypto.getRandomValues(new Uint32Array(1))[0] as number;
}

/** The game in the page: it deals on arrival, times the computer players and takes the visitor's moves. */
export function usePracticeGame() {
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    // Practice chips are the test network's on every deployment. Set before anything formats an amount, and put back on leaving.
    const wasChips = showsChips();
    setDisplayChain(Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID));
    const game = startHand(newPractice(visitSeed(window.location.search)));
    const first = { game, tracker: trackState(emptyTracker(), frame(game).table) };
    setSession((current) => current ?? first);
    return () => {
      if (!wasChips) setDisplayChain(null);
    };
  }, []);

  const view = useMemo(() => (session ? frame(session.game) : null), [session]);

  useEffect(() => {
    if (view === null || view.botDelayMs === null) return;
    const timer = setTimeout(() => setSession((current) => current && step(current, botActs(current.game))), view.botDelayMs);
    return () => clearTimeout(timer);
  }, [view]);

  const nextHand = useCallback(() => setSession((current) => current && step(current, startHand(current.game))), []);

  /** False when nothing was done: the turn it was pressed for is over, or the move is not allowed. */
  const act = (action: 0 | 1 | 2 | 3, amount: bigint, shown: { handId: string; seq: number }): boolean => {
    if (session === null || view === null || view.turn?.seq !== shown.seq || view.table.hand?.handId !== shown.handId) return false;
    const game = heroActs(session.game, { action, amount });
    if (game === session.game) return false;
    setSession(step(session, game));
    return true;
  };

  return { view, handNo: session?.game.handNo ?? 0, tracker: session?.tracker ?? null, act, nextHand };
}
