"use client";

import { parseWeiString, type HandResultView, type HandStage, type PublicTableState } from "@telcoinpoker/shared";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { potOddsPercent, winnableWei } from "../../lib/table/odds";
import { bandLayout, FLAT_QUERY, PORTRAIT_MAX_PX } from "../../lib/table/layout";
import { exactLabel, amountText, unitText, type AmountContext } from "../../lib/table/amounts";
import { cannotCoverFee, STACK_UNDER_FEE_TEXT, turnDeadlineMs } from "../../lib/table/fee";
import { cardsDue, keepPre, livePre, resolvePre, type PreAction, type QueuedPre } from "../../lib/table/preAction";
import { handSummary, resultSeatOf } from "../../lib/table/resultLines";
import type { TableSettings } from "../../lib/table/settings";
import { useLocalNow } from "../../lib/table/useLocalNow";
import { ActionBar, PENDING_TIMEOUT_MS } from "./ActionBar";
import { useMediaQuery, useWindowAtLeast } from "./BarStatus";
import { BotTag, withBotTags } from "../BotTag";
import { AloneAtTable } from "./AloneAtTable";
import { useInvite } from "./InviteFriend";
import inviteStyles from "./InvitePanel.module.css";
import styles from "./Table.module.css";
import { Term } from "./Term";
import { useClockLow, useTurnClock } from "./turnClock";
import { TurnHint, type TurnHintProps } from "./TurnHint";

export interface ActionAreaProps {
  state: PublicTableState;
  mySeat: number | null;
  nowMs: number;
  /** What to say when it is not the player's turn. */
  hint: string;
  /** Replaces the hint with a step the player must take first (for example picking a username). */
  prompt?: ReactNode;
  /** The latest refusal: it ends a pending click. */
  refusal?: string | null;
  /** Goes up with every server notice: the same refusal again also ends a pending click. */
  refusalSeq?: number;
  /** Why the table cannot hear a press right now; a queued action waits for it to clear. */
  blocked?: string | null;
  /** The hand log: docked in the band's left corner, where it cannot cover a seat. */
  log?: ((open: boolean) => ReactNode) | null;
  /** A signed-out visitor's short hand log, over what the band says. */
  watchLog?: ReactNode;
  /** The name of my hand from my hole cards and the board ("Pair of kings"), or null. */
  ownHandName?: string | null;
  /** Opens the list of hand kinds; with it the hand's name is a button. */
  onHandRanks?: () => void;
  /** The finished hand's result is on the felt: the queue column hides until the next hand's cards are dealt. */
  resultShowing?: boolean;
  /** The result on the felt is a voided hand. */
  resultVoided?: boolean;
  /** The finished hand's result, for the line between hands. Without it the state's last result is used. */
  result?: HandResultView | null;
  /** My choice to show or muck the finished hand; stands under its result. */
  afterHand?: ReactNode;
  /** The units for the amounts to read (to win, the result). What is sent, typed or pressed stays in TEL. */
  units?: TableSettings["units"];
  /** The "Explain my options" setting: a hint on my turn. An upright phone has no free line for it, so there a "?" opens it; a sideways one has no room for a 44 px press. */
  explain?: boolean;
  onHideTips?: () => void;
  /** The practice table: no turn has a time limit, a move applies at once and no hand starts by itself. */
  practice?: boolean;
  /** Nothing is asked of the viewer, so the invite to this table may stand beside the line. */
  invite?: boolean;
  /** `shown` is the (hand, turn seq) this action bar was rendered for; the handler refuses a click whose turn is no longer the raw one. False means nothing was sent. */
  onAct: (action: 0 | 1 | 2 | 3, amount: bigint, shown: { handId: string; seq: number }, queued?: boolean) => boolean | void | Promise<boolean | void>;
}

/** The lock of my turn when the server has the action and this page did not send it (another tab or device did). */
const RECEIVED_TEXT = "Action received, waiting for the chain";

/** What each server hand stage means, in words that are true while no seat has the turn. */
export const STAGE_TEXT: Record<HandStage, string> = {
  opening: "Opening the hand on the chain.",
  seeds: "Waiting for players' seeds.",
  dealing: "Dealing the cards.",
  betting: "Dealing…",
  settling: "Settling the hand on the chain.",
};

/** The time left, in the words of the turn line. It ticks by itself, so the band around it does not render on every tick. */
function TimeLeft({ deadlineMs, nowMs }: { deadlineMs: number; nowMs: number }) {
  const remaining = Math.max(0, deadlineMs - useLocalNow(nowMs, true));
  // The server's clock is wall time and the contract's timeout counts seconds of block.timestamp, which moves only with a new block, so a turn can outlive its clock: say so, not "0s".
  const secondsLeft = Math.ceil(remaining / 1000);
  return <>{secondsLeft === 0 ? ": the clock ran out, waiting for the chain to move the hand on" : `, ${secondsLeft}s left`}</>;
}

/** An upright phone's seconds, at the end of the hand's line. The turn line says them to screen readers. */
function SecondsLeft({ deadlineMs, nowMs }: { deadlineMs: number; nowMs: number }) {
  const left = Math.ceil(Math.max(0, deadlineMs - useLocalNow(nowMs, true)) / 1000);
  return <span className={styles.turnSeconds} aria-hidden="true" data-testid="turn-seconds">{left} s</span>;
}

/** The bar on the band's top edge; it runs on my turn only (`deadlineMs` is null otherwise). */
function ClockBar({ deadlineMs, totalMs }: { deadlineMs: number | null; totalMs: number }) {
  return deadlineMs === null ? <div className={styles.clockBar} aria-hidden="true" /> : <RunningClockBar key={`${deadlineMs}:${totalMs}`} deadlineMs={deadlineMs} totalMs={totalMs} />;
}

/** One CSS animation set from the deadline, like the seat's ring. The parent gives it a new key for a new deadline, which starts it again. */
function RunningClockBar({ deadlineMs, totalMs }: { deadlineMs: number; totalMs: number }) {
  const clock = useTurnClock(deadlineMs, totalMs);
  const low = useClockLow(deadlineMs);
  return <div className={`${styles.clockBar} ${styles.running} ${low ? styles.low : ""}`} style={clock} data-testid="clock-bar" aria-hidden="true" />;
}

/** The turn hint with the turn's own clock: from two thirds of the way on it says what a timeout does. */
function LiveTurnHint({ deadlineMs, totalMs, ...hint }: Omit<TurnHintProps, "timeLow"> & { deadlineMs: number; totalMs: number }) {
  return <TurnHint {...hint} timeLow={useClockLow(deadlineMs, totalMs / 3)} />;
}

/** The bottom band: the turn line, the clock bar and, on the player's own turn only, the action bar. Its height never changes. */
export function ActionArea({ state, mySeat, nowMs, hint, prompt = null, refusal = null, refusalSeq = 0, blocked = null, log = null, watchLog = null, ownHandName = null, onHandRanks, resultShowing = false, resultVoided = false, result = null, afterHand = null, units = "tel", explain = false, onHideTips = () => undefined, practice = false, invite = false, onAct }: ActionAreaProps) {
  const hand = state.hand;
  const turn = hand?.turn ?? null;
  const mine = turn !== null && mySeat === turn.seat;
  // The server has the acting seat's action: its clock no longer matters.
  const received = turn?.received === true;
  const turnSeat = turn ? state.seats.find((s) => s.seat === turn.seat) : undefined;
  const me = state.seats.find((s) => s.seat === mySeat);

  // The band's own width decides whether the hand log gets a column of its own or a one-line row above the content.
  const bandRef = useRef<HTMLElement>(null);
  const [bandWidth, setBandWidth] = useState(0);
  useEffect(() => {
    const el = bandRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = (): void => setBandWidth(el.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const band = bandLayout(bandWidth);
  const flat = useMediaQuery(FLAT_QUERY);
  const portrait = !useWindowAtLeast(PORTRAIT_MAX_PX + 1) || flat;

  // Pre-actions: queue a check or fold, or a call, before the turn; sent as a normal action when the turn arrives, cancelled if the bet changed.
  // A choice from an earlier street or hand is dead in the very render that shows the new one, so it can never be sent.
  const [queued, setQueued] = useState<QueuedPre | null>(null);
  const pre = livePre(queued, hand);
  // Only a seated player who is dealt into the running hand has a queue and a hand to show.
  const dealtIn = hand !== null && me !== undefined && me.inHand;
  // A seated stack at or under the hand fee is not dealt in: say so in the status line instead of a wait text.
  const cannotCover = me !== undefined && !(hand !== null && me.inHand) && cannotCoverFee(me.stack, state.rules);
  const waiting = hand !== null && me !== undefined && me.inHand && !me.folded && !me.allIn && !mine && hand.stage === "betting";
  const stack = me ? parseWeiString(me.stack) : 0n;
  const owedRaw = hand && me ? parseWeiString(hand.betToMatch) - parseWeiString(me.streetBet) : 0n;
  const owed = owedRaw <= 0n ? 0n : owedRaw < stack ? owedRaw : stack;
  const sent = useRef<string | null>(null);
  const [sentLock, setSentLock] = useState<{ key: string; text: string; seqAtSend: number } | null>(null);
  const autoChoice = mine && turn && pre && !received ? resolvePre(pre, turn.legal) : null;
  useEffect(() => {
    if (queued !== null && (pre === null || (!waiting && !mine) || (!mine && !keepPre(pre, owed)))) setQueued(null);
  }, [waiting, mine, owed, queued, pre]);
  // The effect below runs once per turn, not once per render, so it reads the turn and the handler of the latest render from here.
  const turnKey = mine && turn && hand ? `${hand.handId}:${turn.seq}` : null;
  const latest = useRef({ hand, turn, onAct, refusalSeq });
  useEffect(() => {
    latest.current = { hand, turn, onAct, refusalSeq };
  });
  // A send made before the connection dropped may be lost, so its lock ends when the table can hear again.
  // Declared before the send below, so a queued send made in that same commit keeps its own lock.
  const wasBlocked = useRef(blocked !== null);
  useEffect(() => {
    if (blocked === null && wasBlocked.current) setSentLock(null);
    wasBlocked.current = blocked !== null;
  }, [blocked]);
  useEffect(() => {
    const now = latest.current;
    if (blocked !== null || turnKey === null || pre === null || !now.hand || !now.turn || sent.current === turnKey) return;
    sent.current = turnKey;
    const chosen = resolvePre(pre, now.turn.legal);
    setQueued(null);
    // A turn that was answered already takes the queued choice with it, unsent.
    if (chosen && now.turn.received !== true) {
      setSentLock({ key: turnKey, text: `${chosen.label} sent (queued), waiting for the chain`, seqAtSend: now.refusalSeq });
      void Promise.resolve(now.onAct(chosen.action, 0n, { handId: now.hand.handId, seq: now.turn.seq }, true)).then((ok) => {
        if (ok === false) setSentLock(null);
      }).catch(() => setSentLock(null));
    }
  }, [turnKey, pre, blocked]);
  // The lock ends like a pending click in the bar: when a refusal arrives, or after the same timeout.
  useEffect(() => {
    if (sentLock === null) return;
    if (refusalSeq !== sentLock.seqAtSend) return setSentLock(null);
    const timer = setTimeout(() => setSentLock(null), PENDING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [sentLock, refusalSeq]);
  const toggle = (next: PreAction): void => setQueued(hand === null || pre?.kind === next.kind ? null : { pre: next, handId: hand.handId, street: hand.street, board: hand.board.length });
  // During a deal nothing can be queued: the card would clear the choice again. The buttons stay in place, disabled.
  const dealing = hand !== null && cardsDue(hand);
  const preButton = (next: PreAction, label: string, disabled = false): ReactNode => (
    <button type="button" className={`tp-preact${pre?.kind === next.kind ? " on" : ""}`} aria-pressed={pre?.kind === next.kind} disabled={disabled || dealing} onClick={() => toggle(next)} data-testid={`pre-${next.kind}`}>
      <span className="box" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );

  // Four fixed places, so a button never moves under the cursor. Fold waits for a bet: a free check is never folded.
  const preBlock = (
    <span className={styles.preRow} data-testid="pre-actions">
      {preButton({ kind: "fold" }, "Fold", owed === 0n)}
      {preButton({ kind: "checkfold" }, "Check / Fold")}
      {owed === 0n ? preButton({ kind: "check" }, "Check") : preButton({ kind: "call", amount: owed.toString() }, `Call ${unitText(owed)}`)}
      {preButton({ kind: "callany" }, "Call any")}
      {pre ? (
        <span className={`t-small c-brass ${styles.preQueued}`} title="Sent when your turn starts." data-testid="pre-queued">
          Queued: {pre.kind === "checkfold" ? "check or fold" : pre.kind === "callany" ? "call any bet" : pre.kind === "call" ? `call ${unitText(pre.amount)}` : pre.kind}
        </span>
      ) : null}
    </span>
  );

  const column = band.mode === "column" && !portrait;
  const callWei = turn && mine && turn.legal.call !== null ? parseWeiString(turn.legal.call) : null;
  const potWei = mySeat !== null && callWei !== null ? winnableWei(state.seats, mySeat, callWei) : 0n;
  const amounts: AmountContext = { units, bigBlind: state.rules.bigBlind };
  const shownAmount = (wei: string | bigint): string => amountText(wei, amounts).text;
  // Between hands: what the last hand paid, for a player at the table.
  const lastResult = result ?? state.lastResult;
  const summary = resultShowing && !turn && me !== undefined && lastResult && (hand === null || hand.handId === lastResult.handId) ? handSummary(lastResult, resultSeatOf(lastResult, me.username), shownAmount) : null;
  const betweenHands = resultShowing && !turn && me !== undefined;
  // Nobody else is seated or buying in, and no hand runs: a wait that will not end by itself.
  const alone = me !== undefined && hand === null && (state.status === "idle" || state.status === "running") && !cannotCover && state.seats.every((s) => s.seat === mySeat) && !state.pending.some((p) => p.kind === "buyIn" && p.seat !== mySeat);
  const aloneBlock = alone ? <AloneAtTable tableId={state.table} botTable={(state.bots?.max ?? state.houseBots) > 0} /> : null;
  // The invite stands beside the line that is there, never on my turn and never a second one beside the alone prompt's own. An upright
  // phone has no turn line: it stands beside my hand's line, or else beside what the hint region says.
  const { button: inviteButton, panel: invitePanel } = useInvite(state.table, "band-invite", "tp-btn small quiet");
  const aloneShown = alone && (betweenHands || prompt === null);
  const inviteSlot = !invite || mine || aloneShown ? null : !portrait ? "turn" : dealtIn && !betweenHands ? "hand" : "hint";
  // The wrapper is always there, so nothing inside is mounted again when the button moves.
  const beside = (slot: "turn" | "hand" | "hint", line: ReactNode): ReactNode => (
    <div className={inviteSlot === slot ? inviteStyles.beside : inviteStyles.through}>
      {line}
      {inviteSlot === slot ? inviteButton : null}
    </div>
  );
  // My turn with nothing sent yet.
  const hintFor = (form: NonNullable<TurnHintProps["form"]>): ReactNode => {
    if (!explain || !mine || !turn || !hand || received || autoChoice || (sentLock && sentLock.key === `${hand.handId}:${turn.seq}`)) return null;
    const words = { legal: turn.legal, stack, betToMatch: parseWeiString(hand.betToMatch), amount: unitText, enabled: true, onHide: onHideTips, form, potOdds: callWei !== null ? potOddsPercent(callWei, potWei) : null };
    return practice ? <TurnHint {...words} timeLow={false} /> : <LiveTurnHint key={turnDeadlineMs(turn)} deadlineMs={turnDeadlineMs(turn)} totalMs={state.rules.actionSeconds * 1000} {...words} />;
  };
  const yourHand = ownHandName !== null || callWei !== null ? (
    <div className={styles.yourHand} data-testid="your-hand">
      <div className={styles.bandTitle}>Your hand</div>
      {!ownHandName ? null : onHandRanks ? (
        <button type="button" className={`${styles.handTitle} ${styles.handNameButton}`} aria-label={`${ownHandName}: see which hand wins`} onClick={onHandRanks} data-testid="own-hand-name">{ownHandName}</button>
      ) : (
        <div className={styles.handTitle} data-testid="own-hand-name">{ownHandName}</div>
      )}
      {callWei !== null ? (
        <dl className={styles.oddsList}>
          <dt><Term id="to-call">To call</Term></dt>
          <dd data-testid="to-call" title={units === "bb" ? `${exactLabel(callWei)} to win ${exactLabel(potWei)}` : undefined}>{shownAmount(callWei)} to win {shownAmount(potWei)}</dd>
          <dt><Term id="pot-odds" hit="up">Pot odds</Term></dt>
          <dd data-testid="pot-odds">{potOddsPercent(callWei, potWei) ?? "-"}</dd>
        </dl>
      ) : null}
    </div>
  ) : null;

  return (
    // Focusable by script only: the invite panel hands the focus here when its button is gone.
    <footer ref={bandRef} tabIndex={-1} className={styles.actionArea}data-testid="action-band" data-seated={me !== undefined ? "true" : undefined} data-my-turn={mine ? "true" : "false"} data-log={portrait ? "none" : band.mode} data-portrait={portrait ? "true" : undefined}>
      <ClockBar deadlineMs={mine && turn && !received && !practice ? turnDeadlineMs(turn) : null} totalMs={state.rules.actionSeconds * 1000} />
      {column ? (
        <aside className={styles.bandLeft} data-testid="queue-column" aria-label="Your turn queue">
          {dealtIn && !resultShowing && hand.stage === "betting" ? (
            <>
              <div className={styles.bandTitle}>{mine ? "Your turn" : "Queue for your turn"}</div>
              {waiting ? preBlock : (hintFor("block") ??<p className="t-small c-3">{mine ? "It is your turn." : "Available while you wait for your turn."}</p>)}
            </>
          ) : null}
        </aside>
      ) : log && !portrait ? (
        log(false)
      ) : null}
      <div className={styles.actionMain}>
        {watchLog}
        {/* On my turn the plate says it already: the line stays for screen readers, and the action bar's status line takes its place.
            On a phone the lit seat says whose turn it is, so only a stack that cannot play is said in words. */}
        {beside("turn", <p className={mine || (portrait && !(cannotCover && !betweenHands)) ? "sr-only" : styles.turnLine} data-testid="turn-indicator" data-seat={turn ? turn.seat : ""}>
          {hand === null && state.seats.length === 0
            ? "No one is seated yet."
            : resultShowing && !turn
            ? resultVoided
              ? "Hand voided. Every chip was returned."
              : "Hand complete."
            : cannotCover
              ? STACK_UNDER_FEE_TEXT
              : turn
            ? practice && mine
              ? "Your turn"
              : (
              <>
                {turnSeat ? turnSeat.username : `Seat ${turn.seat + 1}`}
                {turnSeat?.bot ? <BotTag /> : null}
                {` to act${mine ? " (you)" : ""}`}
                {received || practice ? null : <TimeLeft deadlineMs={turnDeadlineMs(turn)} nowMs={nowMs} />}
              </>
            )
            : hand
              ? STAGE_TEXT[hand.stage]
              : "Waiting for the next hand."}
        </p>)}
        {portrait && dealtIn && !betweenHands ? beside("hand", <div className={styles.handLine}>{yourHand}{flat ? null : hintFor("help")}{!flat && mine && turn && !received && !practice ? <SecondsLeft deadlineMs={turnDeadlineMs(turn)} nowMs={nowMs} /> : null}</div>) : !column && dealtIn ? yourHand : null}
        {mine && turn && hand ? (
          <ActionBar
            key={`${hand.handId}:${turn.seq}`}
            legal={turn.legal}
            onAct={(a, n) => onAct(a, n, { handId: hand.handId, seq: turn.seq })}
            pot={parseWeiString(hand.pot)}
            betToMatch={parseWeiString(hand.betToMatch)}
            myStreetBet={me ? parseWeiString(me.streetBet) : 0n}
            street={hand.street}
            smallBlind={parseWeiString(state.rules.smallBlind)}
            bigBlind={parseWeiString(state.rules.bigBlind)}
            refusal={refusal}
            refusalSeq={refusalSeq}
            blocked={blocked}
            tip={column || portrait ? null : hintFor("line")}
            practice={practice}
            upright={portrait && !flat}
            lockedText={autoChoice && blocked === null ? `${autoChoice.label} sent (queued), waiting for the chain` : sentLock && sentLock.key === `${hand.handId}:${turn.seq}` ? sentLock.text : received ? RECEIVED_TEXT : null}
          />
        ) : (
          beside("hint", <div className={styles.actionHint} role="status">
            {betweenHands ? (
              <div className={styles.handSummary} data-testid="hand-summary">
                {summary ? <p className={styles.handTitle}>{withBotTags(summary)}</p> : null}
                {afterHand}
                {aloneBlock ?? (state.status !== "running" || practice ? null : <p className="t-small c-2">{cannotCoverFee(me.stack, state.rules) && hand === null ? STACK_UNDER_FEE_TEXT : "Next hand starts shortly"}</p>)}
              </div>
            ) : (
              prompt ?? (mySeat === null ? hint : (aloneBlock ?? (portrait && !turn && !cannotCover ? <span aria-hidden="true">{hand ? STAGE_TEXT[hand.stage] : "Waiting for the next hand."}</span> : null)))
            )}
            {/* The result is not on display (an old one, to a player alone), but their hand may still be shown or mucked. */}
            {!practice && !betweenHands && hand === null && me !== undefined ? afterHand : null}
            {waiting && !column ? preBlock : null}
          </div>)
        )}
        {invitePanel}
      </div>
      {column ? <aside className={styles.bandRight} aria-label="Your hand">{dealtIn ? yourHand : null}</aside> : null}
    </footer>
  );
}
