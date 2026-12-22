"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from "react";
import { turnTimeoutCall, type CallData, type ChainContext } from "../../lib/table/chain";
import { chainNowSec, exitLabel, exitStatus, turnTimeoutStatus, type ExitStatus } from "../../lib/table/exits";
import { forceExitRefusal, UNKNOWN_FORCE_EXIT, type ForceExitFacts } from "../../lib/table/forceExit";
import { switchWalletToTable } from "../../lib/table/readClient";
import { requestBusy } from "../../lib/table/renewKey";
import { explorerTxUrl } from "../../lib/table/tx";
import { viewProbes } from "../../lib/table/txGuard";
import { useEndedWithdrawals } from "../../lib/table/useEndedWithdrawals";
import { useExitFacts, type ChainExitFacts, type ReadNow } from "../../lib/table/useExitFacts";
import { useTxList } from "../../lib/table/useTxList";
import styles from "./Table.module.css";
import { Ticker } from "./Ticker";

/** The "Time out this turn" control. */
export interface TurnTimeoutProps {
  status: ExitStatus;
  /** Why the button is locked by an earlier press: its transaction waits for the wallet or for a block, or the page has not read the new turn yet. */
  lock: "wallet" | "chain" | "reading" | null;
  /** How the last press ended. */
  result: { text: string; failed: boolean; url: string | null } | null;
  onPress: () => void;
}

export interface ExitsProps {
  onLeaveDirect: () => void;
  onVoid: () => void;
  onForceExit: () => void;
  /** Whether the timed exits are due yet, from the contract's timeouts in seconds. Absent means unknown. */
  status?: ExitStatus;
  /** What the contract asks of a force exit beyond the timeout. Absent means unknown. */
  force?: ForceExitFacts;
  /** Why the last press of Void or Force exit sent nothing. */
  voidResult?: string | null;
  forceResult?: string | null;
  /** Absent: the control is not drawn. */
  turn?: TurnTimeoutProps;
  panelRef?: Ref<HTMLElement>;
}

const LOCK_LABEL = { wallet: "Confirm in your wallet", chain: "Waiting for the chain", reading: "Reading the chain" } as const;

/** Ends the turn of the seat to act when the table service no longer does. It is drawn in every phase, so the exits below it never move. */
function TurnTimeout({ status, lock, result, onPress }: TurnTimeoutProps) {
  const off = lock !== null || status.state === "wait" || status.state === "none";
  const countdown = lock === null ? exitLabel(status) : null;
  return (
    <div className={styles.exit}>
      <button type="button" className="tp-btn" onClick={onPress} disabled={off} aria-busy={lock !== null} data-exit={off ? "waiting" : "enabled"} data-testid="time-out-turn">
        {lock === null ? "Time out this turn" : LOCK_LABEL[lock]}
      </button>
      {countdown ? (
        <span className="t-small c-amber" role="status" data-testid="time-out-turn-countdown">
          {countdown}
        </span>
      ) : null}
      {status.state === "none" ? (
        <span className="t-small c-3" data-testid="time-out-turn-unavailable">
          Not available now: no player is on the clock.
        </span>
      ) : null}
      {result ? (
        <span className={`t-small ${result.failed ? "c-coral" : "c-2"}`} role="status">
          <span data-testid="time-out-turn-result">{result.text}</span>
          {result.url ? (
            <>
              {" "}
              <a href={result.url} target="_blank" rel="noreferrer">
                View on explorer
              </a>
            </>
          ) : null}
        </span>
      ) : null}
      <span className="t-small c-3" data-testid="time-out-turn-about">
        For when the table service has stopped answering while players are betting. Once a turn&apos;s clock has run out, anyone may end
        that turn: the player to act checks if a check is free and folds if not, even if it is you. One press ends one turn and pays out
        nothing by itself. When the betting is over, Void stalled hand and Force exit take over. Reloading the page restarts the wait,
        here and for those two.
      </span>
    </div>
  );
}

/**
 * The wallet exits. "Leave from my wallet" is never disabled, whatever the table, pause or connection state (CLAUDE.md: players can
 * always get out). The two timed exits (void and force exit) wait for the contract's clock, which counts seconds from the hand's
 * last progress: they show "Available in Ns" and unlock when the chain's time, as far as the page can prove it, passes it. Force exit
 * also needs a leave request on the chain (forceExit.ts). If the facts are unknown they stay usable, with a warning that the chain
 * decides and a press too early costs a fee. "Leave table" sits in the top bar.
 */
export function Exits({ onLeaveDirect, onVoid, onForceExit, status = { state: "unknown" }, force = UNKNOWN_FORCE_EXIT, voidResult = null, forceResult = null, turn, panelRef }: ExitsProps) {
  const timedOff = status.state === "wait" || status.state === "none";
  const refusal = forceExitRefusal(force, status);
  // The countdown stands beside Force exit only when time is all that is missing.
  const onlyTimeMissing = force.seated !== false && force.leaving !== false;
  const countdown = exitLabel(status);
  const countdownNote = (id: string): React.ReactNode =>
    countdown ? (
      <span className="t-small c-amber" role="status" data-testid={`${id}-countdown`}>
        {countdown}
      </span>
    ) : null;
  const pressNotes = (id: string, usable: boolean, result: string | null): React.ReactNode => (
    <>
      {usable && status.state === "unknown" ? (
        <span className="t-small c-amber" data-testid={`${id}-unread`}>
          The page could not read the wait from the chain, so the chain decides: a press that is too early costs a fee and does nothing.
        </span>
      ) : null}
      {result !== null ? (
        <span className="t-small c-coral" role="status" data-testid={`${id}-result`}>
          {result}
        </span>
      ) : null}
    </>
  );
  return (
    <section ref={panelRef} className={`tp-panel ${styles.section}`} data-testid="exits" aria-label="Exits">
      <h2 className="t-h3">If the table stops</h2>
      <p className="t-small c-2">You can always get out. These work without the table service.</p>
      <div className={styles.exit}>
        <button type="button" className="tp-btn" onClick={onLeaveDirect} data-exit="enabled" data-testid="leave-direct">
          Leave from my wallet
        </button>
        <span className="t-small c-3">Sends the leave request from your own wallet. It works even if the table service is down.</span>
      </div>
      {turn ? <TurnTimeout {...turn} /> : null}
      <div className={styles.exit}>
        <button type="button" className="tp-btn" onClick={onVoid} disabled={timedOff} data-exit={timedOff ? "waiting" : "enabled"} data-testid="void-hand">
          Void stalled hand
        </button>
        {countdownNote("void")}
        {status.state === "none" ? (
          <span className="t-small c-3" data-testid="void-unavailable">
            Not available now: there is no stalled hand to void (in betting, a turn whose clock has run out has to be timed out first).
          </span>
        ) : null}
        {pressNotes("void", !timedOff, voidResult)}
        <span className="t-small c-3">If the hand has made no progress for the contract&apos;s timeout, anyone can void it and every chip, the hand fee included, is refunded.</span>
      </div>
      <div className={styles.exit}>
        <div className={styles.inline}>
          <button type="button" className="tp-btn" onClick={onForceExit} disabled={refusal !== null} data-exit={refusal !== null ? "waiting" : "enabled"} data-testid="force-exit">
            Force exit
          </button>
          {onlyTimeMissing ? countdownNote("force-exit") : null}
        </div>
        {refusal !== null ? (
          <span className="t-small c-2" data-testid="force-exit-reason">
            {refusal}
          </span>
        ) : null}
        {pressNotes("force-exit", refusal === null, forceResult)}
        <span className="t-small c-3">After you asked to leave, this voids a stalled hand and pays out your stack once the timeout has passed.</span>
      </div>
    </section>
  );
}

const EXIT_TICK_MS = 1000;

/** Whether the element is on the screen: false in a closed drawer, scrolled out of it or not drawn. True where the browser cannot tell. */
function useOnScreen(el: HTMLElement | null): boolean {
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => setOnScreen(entries.at(-1)?.isIntersecting ?? true));
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return el !== null && onScreen;
}

const NOTHING_TO_REFRESH = (): void => undefined;
const WALLET_ELSEWHERE = "Your wallet is not on this table's network. Nothing was sent. Switch the network in your wallet to continue.";
const CHAIN_UNREADABLE = "The chain could not be read. Nothing was sent. Try again.";
const TURN_ENDED = "Your transaction ended a turn.";
const TURN_MOVED_ON = "That turn is over. Your own transaction has no receipt: it was replaced in your wallet or is still waiting.";
const TX_REPLACED = "Your transaction was canceled or replaced in your wallet.";
const MINED_TOO_LATE = "The chain rejected this transaction. That turn is already over.";

const nowSecOf = (f: ChainExitFacts): number | null => (f.offsetMs === null ? null : chainNowSec(f.offsetMs));
const turnStatusOf = (f: ChainExitFacts): ExitStatus => turnTimeoutStatus({ ...f, nowSec: nowSecOf(f) });

/** Why a press sends nothing, from facts read at the press, or null when it may be sent. `shown` is the turn the player was looking at. */
function pressRefusal(now: ChainExitFacts, shown: string | null): string | null {
  if (!now.handOpen) return "The chain shows no open hand.";
  const status = turnStatusOf(now);
  if (status.state === "none") return "No player is on the clock now. Nothing was sent.";
  if (shown !== null && now.turn !== shown) return "The turn changed before your press. Nothing was sent.";
  if (status.state === "wait") return `It is too early to time out this turn. Nothing was sent. Try again in ${status.seconds}s.`;
  return status.state === "unknown" ? CHAIN_UNREADABLE : null;
}

interface Press {
  started: number;
  /** The turn it ends and the call it sends, once the chain was read. */
  target: { turn: string | null; call: CallData } | null;
}

/**
 * Sends `timeout` for the open hand from the player's own wallet, with the same guards as the page's other wallet transactions, and
 * says until when the button stays locked. `facts` is what the page last read; a press reads the chain again and sends nothing unless
 * the turn the player saw is still on and long past its deadline. Returns what TurnTimeout needs, for a moment.
 */
function useTurnTimeout(chain: ChainContext | null, facts: ChainExitFacts, readNow: ReadNow) {
  const turnNow = facts.turn;
  // Why a press sent nothing; the outcome of a sent one comes from its transaction.
  const [refusal, setRefusal] = useState<string | null>(null);
  // What the page found out about a sent transaction that its receipt does not say.
  const [note, setNote] = useState<string | null>(null);
  // The press in flight. The ref stops a second click before the next render; the state draws it.
  const inFlight = useRef<number | null>(null);
  const [current, setCurrent] = useState<Press | null>(null);
  const [endedTurn, setEndedTurn] = useState<string | null>(null);
  const ensureChain = useCallback(async (): Promise<boolean> => {
    if (chain !== null && (await switchWalletToTable(chain.provider, chain.config.chainId))) return true;
    setRefusal(WALLET_ELSEWHERE);
    return false;
  }, [chain]);
  const probes = useMemo(() => (chain ? viewProbes(chain.config) : undefined), [chain]);
  const { txs, runOutcome } = useTxList(chain?.provider ?? null, chain?.owner ?? null, NOTHING_TO_REFRESH, ensureChain, chain?.config.chainId ?? null, probes, chain?.reader ?? null);
  const last = txs[0];

  // A sent transaction locks until it has a receipt, the chain shows its turn is over, or the wallet replaced it: one that was sped up or
  // canceled in the wallet never gets a receipt under the hash the page knows. The lock also ends while a transaction may still be on its
  // way: 3 minutes into a prompt that never answers, after a wallet error that may have come after the broadcast, and after 20 minutes
  // without a receipt. The next press reads the turn again, so it is refused once that transaction was mined. While it still waits, a
  // second one is sent; the contract then refuses the later of the two, unless the next seat to act is leaving.
  const target = current?.target ?? null;
  const tx = target === null ? undefined : txs.find((t) => t.call === target.call);
  const sentHash = tx?.status === "sent" ? tx.hash : null;
  const busy = (started: number | null, nowMs: number): boolean => started !== null && (sentHash !== null || requestBusy(started, nowMs));
  const release = useCallback((why: string): void => {
    inFlight.current = null;
    setCurrent(null);
    setNote(why);
  }, []);
  const movedOn = target !== null && sentHash !== null && facts.phase !== null && turnNow !== target.turn;
  useEffect(() => {
    if (movedOn) release(TURN_MOVED_ON);
  }, [movedOn, release]);
  // `unwatched` stays false: that path of the hook is for a withdrawal's amount.
  useEndedWithdrawals(chain, target !== null && sentHash !== null ? [{ call: target.call, hash: sentHash, unwatched: false }] : [], () => release(TX_REPLACED));

  const send = async (on: ChainContext, started: number): Promise<void> => {
    const now = await readNow();
    if (now === null || now.handId === null) return setRefusal(CHAIN_UNREADABLE);
    const why = pressRefusal(now, turnNow);
    if (why !== null) return setRefusal(why);
    const call = turnTimeoutCall(on, now.handId);
    setCurrent({ started, target: { turn: now.turn, call } });
    const outcome = await runOutcome("Time out this turn", call);
    // Released or pressed again meanwhile: what follows is no longer about this press.
    if (inFlight.current !== started) return;
    if (outcome === "included") setEndedTurn(now.turn);
    if (outcome !== "failed") return;
    const after = await readNow();
    if (after !== null && after.turn !== now.turn && inFlight.current === started) setNote(MINED_TOO_LATE);
  };
  const onPress = async (): Promise<void> => {
    const started = Date.now();
    if (busy(inFlight.current, started)) return;
    if (!chain?.owner) return setRefusal("Connect your wallet first.");
    setRefusal(null);
    setNote(null);
    inFlight.current = started;
    setCurrent({ started, target: null });
    try {
      await send(chain, started);
    } finally {
      if (inFlight.current === started) {
        inFlight.current = null;
        setCurrent(null);
      }
    }
  };

  const lockAt = (nowMs: number): TurnTimeoutProps["lock"] => {
    if (current !== null && busy(current.started, nowMs)) return sentHash !== null ? "chain" : target === null || tx?.status === "failed" ? "reading" : "wallet";
    // The turn just ended is still on the page until the next reading: a press now would be for a turn the player has not seen.
    return endedTurn !== null && endedTurn === turnNow ? "reading" : null;
  };
  // A note counts while its transaction has no receipt, or explains one that was mined and refused.
  const noteCounts = last !== undefined && last.hash !== null && (last.status === "sent" ? note !== MINED_TOO_LATE : last.status === "failed" && note === MINED_TOO_LATE);
  const text = refusal ?? (last?.status === "included" ? TURN_ENDED : ((noteCounts ? note : null) ?? last?.message ?? null));
  const result = text === null ? null : { text, failed: refusal !== null || last?.status === "failed", url: refusal === null ? explorerTxUrl(chain?.config.explorerUrl ?? null, last?.hash ?? null) : null };
  return { pending: current !== null, at: (nowMs: number) => ({ lock: lockAt(nowMs), result, onPress: () => void onPress() }) };
}

/** Why a press of Void sends nothing, from facts read at the press, or null when it may be sent. Facts still unknown do not stop it. */
function voidRefusal(now: ChainExitFacts, status: ExitStatus): string | null {
  if (now.handOpen === false) return "The chain shows no open hand. Nothing was sent.";
  if (status.state === "none") return "This hand cannot be voided now. Nothing was sent.";
  return status.state === "wait" ? "It is too early to void this hand. Nothing was sent." : null;
}

function forceRefusal(now: ChainExitFacts, status: ExitStatus): string | null {
  const why = forceExitRefusal(now, status);
  return why === null ? null : `${why} Nothing was sent.`;
}

/** A press of Void or Force exit waits this long for the chain's answer, then counts the chain as unreadable. */
const PRESS_READ_MS = 10_000;

async function readWithin(readNow: ReadNow): Promise<ChainExitFacts | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), PRESS_READ_MS);
  });
  try {
    return await Promise.race([readNow(), limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A press of Void or Force exit: it reads the chain again and sends nothing when the chain would refuse. A chain that cannot be read
 * never stops it, because players can always get out. `send` gets the facts just read, or null.
 */
function useCheckedPress(readNow: ReadNow, refuse: (now: ChainExitFacts) => string | null, send: (now: ChainExitFacts | null) => void) {
  const [result, setResult] = useState<string | null>(null);
  const reading = useRef(false);
  const press = async (): Promise<void> => {
    if (reading.current) return;
    reading.current = true;
    setResult(null);
    const now = await readWithin(readNow);
    reading.current = false;
    const why = now === null ? null : refuse(now);
    if (why === null) send(now);
    else setResult(why);
  };
  return { result, onPress: () => void press() };
}

export interface LiveExitsProps extends Omit<ExitsProps, "onVoid" | "status" | "force" | "voidResult" | "forceResult" | "turn" | "panelRef"> {
  chain: ChainContext | null;
  tableId: number;
  /** Gets the table's open hand as last read from the chain, or null when it was never read. */
  onVoid: (openHand: bigint | null) => void;
  /** The timeouts in seconds as the table service gives them, null while unknown. They count only while the contract's own cannot be read. */
  seedTimeout: number | null;
  settleTimeout: number | null;
  /** A value that changes with every table message; when it stands still the table may be dead and the chain is read more often. */
  activity?: unknown;
  /** Whether the table service shows the player seated; null (or absent) while it has said nothing. */
  serverSeated?: boolean | null;
}

/**
 * The exits with their own chain reads and their own one-second clock, so neither re-renders the page. They are drawn unless the table
 * service and the chain both say the player has no seat, so a service that is down or behind never hides them.
 */
export function LiveExits({ chain, tableId, seedTimeout, settleTimeout, activity, serverSeated = null, onLeaveDirect, onVoid, onForceExit }: LiveExitsProps) {
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  // A silent table speeds the reads up only for a player who may have a seat there.
  const { readNow, lastHandId, ...facts } = useExitFacts(chain, tableId, useOnScreen(panel), serverSeated === false ? undefined : activity);
  const { phase, seated, leaving, handOpen } = facts;
  const turnTimeout = useTurnTimeout(chain, facts, readNow);
  const voidStatusOf = (f: ChainExitFacts): ExitStatus =>
    exitStatus({ ...f, seedTimeout: f.seedTimeout ?? seedTimeout, settleTimeout: f.settleTimeout ?? settleTimeout, nowSec: nowSecOf(f) });
  const voiding = useCheckedPress(readNow, (now) => voidRefusal(now, voidStatusOf(now)), (now) => onVoid(now?.handId ?? lastHandId()));
  const forcing = useCheckedPress(readNow, (now) => forceRefusal(now, voidStatusOf(now)), () => onForceExit());
  if (serverSeated === false && seated === false) return null;
  return (
    <Ticker everyMs={EXIT_TICK_MS} active={phase !== null || turnTimeout.pending}>
      {(nowMs) => (
        <Exits
          onLeaveDirect={onLeaveDirect}
          onVoid={voiding.onPress}
          onForceExit={forcing.onPress}
          voidResult={voiding.result}
          forceResult={forcing.result}
          panelRef={setPanel}
          force={{ seated, leaving, handOpen }}
          status={voidStatusOf(facts)}
          turn={{ ...turnTimeout.at(nowMs), status: turnStatusOf(facts) }}
        />
      )}
    </Ticker>
  );
}
