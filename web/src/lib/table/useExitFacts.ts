"use client";

import { Phase } from "@telcoinpoker/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { handMetaOf, handView, latestBlockTime, openHandOf, seatLeaving, seatOfOwner, tableTimeoutsOf, type ChainContext, type TableTimeouts } from "./chain";
import { chainOffsetMs, EXIT_POLL_S } from "./exits";
import { UNKNOWN_FORCE_EXIT, type ForceExitFacts } from "./forceExit";

/** How often the facts are read while they can change the screen, and while they cannot. */
const POLL_MS = EXIT_POLL_S * 1000;
const IDLE_POLL_MS = 15_000;
/** A table that sent nothing for this long may be dead, so the exits matter now. */
const QUIET_MS = 10_000;

export interface ChainExitFacts extends ForceExitFacts {
  /** The open hand's id, 0 when there is none, null when unknown. */
  handId: bigint | null;
  phase: number | null;
  lastProgress: number | null;
  /** The table's timeouts in seconds, from the contract. */
  actTimeout: number | null;
  seedTimeout: number | null;
  settleTimeout: number | null;
  /** Whether the seat to act has asked to leave; null when unknown or when nobody is to act. */
  actorLeaving: boolean | null;
  /** Names the turn on the chain (hand and action number) while players are betting, else null. */
  turn: string | null;
  /** The highest `chainOffsetMs` (exits.ts) of the timestamps read so far, or null before the first. */
  offsetMs: number | null;
}

export type ReadNow = () => Promise<ChainExitFacts | null>;

const UNKNOWN_TIMEOUTS = { actTimeout: null, seedTimeout: null, settleTimeout: null };
const UNKNOWN: ChainExitFacts = { ...UNKNOWN_FORCE_EXIT, ...UNKNOWN_TIMEOUTS, handId: null, phase: null, lastProgress: null, actorLeaving: null, turn: null, offsetMs: null };

interface LastSeen {
  handId: bigint;
  seat: number | null;
  /** The seat to act while players are betting. */
  actorSeat: number | null;
  timeouts: TableTimeouts | null;
  offsetMs: number | null;
}

const NOTHING_SEEN: LastSeen = { handId: 0n, seat: null, actorSeat: null, timeouts: null, offsetMs: null };

/** `offsetMs`, or the offset of a timestamp just read when that is higher. A null timestamp or offset says nothing. */
function laterOffset(offsetMs: number | null, chainSec: number | null): number | null {
  if (chainSec === null) return offsetMs;
  return offsetMs === null ? chainOffsetMs(chainSec) : Math.max(offsetMs, chainOffsetMs(chainSec));
}

const readHand = (chain: ChainContext, handId: bigint) => Promise.all([handView(chain, handId), handMetaOf(chain, handId)]);

/**
 * One reading. The hand, the seat and the seat to act of the previous reading are asked about in the same breath as "which hand, which
 * seat", so while none changes the whole reading is one request; a new hand or seat costs one more, and so does a new seat to act.
 */
async function readFacts(chain: ChainContext, tableId: number, last: LastSeen): Promise<{ facts: ChainExitFacts; seen: LastSeen }> {
  const owner = chain.owner ?? null;
  const [handId, seat, lastHand, lastLeaving, blockTime, lastActorLeaving, timeouts] = await Promise.all([
    openHandOf(chain, tableId),
    owner === null ? null : seatOfOwner(chain, tableId, owner),
    last.handId === 0n ? null : readHand(chain, last.handId),
    last.seat === null ? null : seatLeaving(chain, tableId, last.seat),
    latestBlockTime(chain.reader),
    last.actorSeat === null ? null : seatLeaving(chain, tableId, last.actorSeat),
    // Fixed at the table's creation: read once. Without it the other facts still count.
    last.timeouts ?? tableTimeoutsOf(chain, tableId).catch(() => null),
  ]);
  const [hand, leaving] = await Promise.all([
    handId === 0n ? null : handId === last.handId ? lastHand : readHand(chain, handId),
    seat === null ? null : seat === last.seat ? lastLeaving : seatLeaving(chain, tableId, seat),
  ]);
  // The last progress is a block's time as well, so it counts where the reader serves no blocks.
  const offsetMs = laterOffset(laterOffset(last.offsetMs, blockTime), hand === null ? null : hand[1].lastProgress);
  const betting = hand !== null && hand[0].phase === Phase.Betting;
  const actorSeat = betting ? (hand[1].seats[hand[0].toAct] ?? null) : null;
  const actorLeaving = actorSeat === null ? null : actorSeat === last.actorSeat ? lastActorLeaving : await seatLeaving(chain, tableId, actorSeat);
  return {
    facts: {
      seated: owner === null ? null : seat !== null,
      leaving,
      handOpen: handId !== 0n,
      handId,
      phase: hand === null ? 0 : hand[0].phase,
      lastProgress: hand === null ? 0 : hand[1].lastProgress,
      ...(timeouts ?? UNKNOWN_TIMEOUTS),
      actorLeaving,
      turn: betting ? `${handId}:${hand[0].nextSeq}` : null,
      offsetMs,
    },
    seen: { handId, seat, actorSeat, timeouts, offsetMs },
  };
}

/** True once `activity` has not changed for QUIET_MS. Without an activity to watch it stays false. */
function useQuiet(activity: unknown): boolean {
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    setQuiet(false);
    if (activity === undefined) return;
    const timer = setTimeout(() => setQuiet(true), QUIET_MS);
    return () => clearTimeout(timer);
  }, [activity]);
  return quiet;
}

/**
 * The open hand's chain phase and last-progress time and the player's own seat, read through the read-only reader without the table
 * service. Unknown until read. `visible`: the exits are on the screen; `activity`: changes with every table message. `readNow` reads
 * them at once, for a press that must not rest on an older reading; null when the chain could not be read. `lastHandId` is the open hand
 * of the last reading that worked, or null.
 */
export function useExitFacts(chain: ChainContext | null, tableId: number, visible: boolean, activity?: unknown): ChainExitFacts & { readNow: ReadNow; lastHandId: () => bigint | null } {
  const [facts, setFacts] = useState<ChainExitFacts>(UNKNOWN);
  const quiet = useQuiet(activity);
  const pollMs = visible || quiet ? POLL_MS : IDLE_POLL_MS;
  const seen = useRef<LastSeen>(NOTHING_SEEN);
  const lastReadMs = useRef<number | null>(null);
  // Readings can overlap: one that started before the newest one kept is dropped, so the facts never go back in time.
  const started = useRef(0);
  const kept = useRef(0);
  // The chain and contract the clock was read from.
  const clockSource = useRef<string | null>(null);
  useEffect(() => {
    // Another chain, wallet or table: nothing read before counts, except the chain's time while the chain and the contract stay the same.
    const source = chain === null ? clockSource.current : `${chain.config.chainId}:${chain.config.contracts.handLedger}`;
    seen.current = { ...NOTHING_SEEN, offsetMs: source === clockSource.current ? seen.current.offsetMs : null };
    clockSource.current = source;
    lastReadMs.current = null;
    kept.current = started.current;
  }, [chain, tableId]);
  const lastHandId = useCallback((): bigint | null => (seen.current.handId === 0n ? null : seen.current.handId), []);
  const readNow = useCallback(async (): Promise<ChainExitFacts | null> => {
    if (!chain) return null;
    const order = ++started.current;
    const next = await readFacts(chain, tableId, seen.current).catch(() => null);
    if (order > kept.current) {
      kept.current = order;
      if (next !== null) seen.current = next.seen;
      setFacts(next?.facts ?? UNKNOWN);
    }
    return next?.facts ?? null;
  }, [chain, tableId]);
  useEffect(() => {
    if (!chain) return;
    const read = async (): Promise<void> => {
      lastReadMs.current = Date.now();
      await readNow();
    };
    // A change of pace keeps the time since the last reading, so it never adds one that is not due.
    let timer: ReturnType<typeof setInterval> | undefined;
    const wait = lastReadMs.current === null ? 0 : Math.max(0, lastReadMs.current + pollMs - Date.now());
    const first = setTimeout(() => {
      void read();
      timer = setInterval(() => void read(), pollMs);
    }, wait);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [chain, readNow, pollMs]);
  return { ...facts, readNow, lastHandId };
}
