"use client";

import { parseWeiString, type HandResultView, type PublicTableState } from "@telcoinpoker/shared";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { ActionTag } from "../../lib/table/actionLog";
import { amountText, type AmountContext } from "../../lib/table/amounts";
import { emptyTracker, type ActionTracker } from "../../lib/table/actionLog";
import { useChoreo } from "./useChoreo";
import { CountText } from "./CountText";
import { winningCards } from "../../lib/table/bestFive";
import { heldAmounts, seatOutcome } from "../../lib/table/heldResult";
import { livePots, potSplitText } from "../../lib/table/livePots";
import { resultLines, resultSeatOf, takenSince } from "../../lib/table/resultLines";
import { readPots } from "../../lib/table/serverFields";
import { motionMult } from "../../lib/table/motion";
import { ChipStack } from "./ChipStack";
import { BrandLockup } from "../../app/BrandMark";
import type { CommitmentCheck } from "../../lib/table/commitment";
import { turnDeadlineMs } from "../../lib/table/fee";
import { boardBox, bubbleBox, bubbleOverRevealed, bubblesUnder,CHAT_DOCK_MAX_SEATS, chatDockBox, compactLogBox, feltMarkPx, remainingPotsBox, resultRowPlan, revealShift, fitStage, isLowPort, LAYOUTS, portraitStage, seatSlots, slotOf, standing,tagAnchor, tagPlace, textFit, TIGHT_FIT, type LayoutName } from "../../lib/table/layout";
import type { TableSettings } from "../../lib/table/settings";
import type { OwnHole } from "../../lib/table/useTableSocket";
import { CompactLog } from "./ActionLog";
import { CardFace } from "./CardFace";
import { bettingClosed } from "../../lib/table/runout";
import { cardsOnTable, holeDealt, isMucked, type TableCards } from "../../lib/table/shownCards";
import { SeatView } from "./SeatView";
import { Disclosure } from "./Term";
import { LOW_CLOCK_MS } from "./turnClock";
import { fitsNarrowLine, ResultLine } from "./ResultLine";
import type { ChatMessageView } from "@telcoinpoker/shared";
import chatStyles from "../chat/Chat.module.css";
import { FeltChat, type GlanceProps } from "../chat/ChatGlance";
import { SpeechBubble } from "../chat/SpeechBubble";
import styles from "./Table.module.css";

const EMPTY_TRACKER = emptyTracker();
const POT_STEP_MS = 1040;
const FAN = ["-6deg", "5deg"];
const OVERLAP = "calc(var(--card-w) * -0.25)";
// Constant objects, so a memoized card sees the same style on every render.
const HERO_CARD_STYLES: readonly CSSProperties[] = [{ rotate: FAN[0] }, { rotate: FAN[1], marginLeft: OVERLAP }];

export interface StageProps {
  /** The chat in the free corner of the wide felt; null while the drawer shows it, or when there is no chat. */
  chat?: (GlanceProps & { onRead: () => void }) | null;
  /** What players wrote in the last seconds, by username: a bubble at their seat. */
  speech?: ReadonlyMap<string, ChatMessageView>;
  onOpenChat?: () => void;
  state: PublicTableState;
  mySeat: number | null;
  /** Who I am: finds my row of a result also after I left or changed seats. Absent: whoever sits at `mySeat`. */
  username?: string | null;
  hole: OwnHole | null;
  commitment: CommitmentCheck | null;
  result: HandResultView | null;
  canSit: boolean;
  /** Bot seats at a full table that the viewer may take now. */
  takeSeats?: number[];
  /** Free seats the table service keeps for other players. */
  heldSeats?: number[];
  /** Players who ran out of chips and have not left: shown at their held seat until they decide. */
  bustHeld?: { seat: number; username: string }[];
  /** Show or muck, drawn where my cards sit. */
  choice?: ReactNode;
  /** The Sit buttons are shown but wait for the table service to accept the session key. */
  keyPending?: boolean;
  settings: TableSettings;
  layoutName: LayoutName;
  nowMs: number;
  onSit: (seat: number) => void;
  /** A tap on an empty seat that cannot be sat in yet (SeatView). */
  onEmptySeat?: (seat: number) => void;
  onBotMenu?: (seat: number, x: number, y: number) => void;
  onSeatMenu?: (seat: number, x: number, y: number) => void;
  actions?: Record<number, ActionTag>;
  /** My own action that was sent and is not confirmed yet: drawn at my seat. */
  pendingAction?: ActionTag | null;
  /** What the last confirmed states added: the motion layer plays it. */
  tracker?: ActionTracker;
  /** What the log may already tell; it lags `tracker` while run-out cards lie face down. */
  logTracker?: ActionTracker;
  /** A small Receipt chip near the result line while the drawer is closed. */
  showReceiptChip?: boolean;
  onOpenReceipt?: () => void;
  /** A seat the player asked to sit at, until the table state shows them seated. */
  sitting?: number | null;
  /** The player pressed Leave: shown at once, before the state carries the pending leave. */
  leaving?: boolean;
  /** The practice table: no turn has a time limit, and there is nothing to check the viewer's cards against. */
  practice?: boolean;
}

/** The hole cards that lie face up at this seat: shown in the settled hand, or tabled in an all-in before it settles (never the viewer's own: those show in own-hole). */
function revealOf(state: PublicTableState, result: HandResultView | null, seat: number, mySeat: number | null, winning: ReadonlySet<number> | null): { handId: string; cards: TableCards; lit: number[] | null } | null {
  if (seat === mySeat) return null;
  if (!result) {
    const tabled = state.seats.find((s) => s.seat === seat)?.hole;
    return state.hand && tabled ? { handId: state.hand.handId, cards: tabled, lit: null } : null;
  }
  const row = result.voided ? undefined : result.seats.find((s) => s.seat === seat);
  const cards = row ? cardsOnTable(row) : null;
  return cards ? { handId: result.handId, cards, lit: winning ? cards.filter((c) => c !== null && winning.has(c)).map(Number) : null } : null;
}

/** True for a seat that went to the end of a settled hand without showing a card. */
function muckedAt(result: HandResultView | null, seat: number): boolean {
  const row = result && !result.voided ? result.seats.find((s) => s.seat === seat) : undefined;
  return row !== undefined && isMucked(row);
}

const place = (p: readonly [number, number]): CSSProperties => ({ left: p[0], top: p[1] });

/** Scales the fixed-size stage to the room it sits in. */
function useFit(layoutName: LayoutName) {
  const roomRef = useRef<HTMLDivElement>(null);
  const [{ L: measured, fit }, setFit] = useState({ L: LAYOUTS[layoutName], fit: { s: 1, x: 0, y: 0 } });
  useEffect(() => {
    const room = roomRef.current;
    if (!room) return;
    const measure = (): void => {
      const { width, height } = room.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      const L = layoutName === "port" ? portraitStage(width, height) : LAYOUTS[layoutName];
      // The widened low oval is a new object each time: keep the one already drawn when its width has not moved.
      setFit((was) => ({ L: was.L.w === L.w && was.L.h === L.h ? was.L : L, fit: fitStage(width, height, L) }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(room);
    return () => observer.disconnect();
  }, [layoutName]);
  // Before the first measure of a new layout name the old one's design is not drawn.
  const L = layoutName === "port" && isLowPort(measured) ? measured : LAYOUTS[layoutName];
  return { roomRef, fit, L };
}

export function Stage(props: StageProps) {
  const { state, mySeat, hole, commitment, result, settings, layoutName, nowMs } = props;
  const { roomRef, fit, L: oval } = useFit(layoutName);
  const cardSize = isLowPort(oval) ? "s" : settings.cards;
  // A viewer with cards in this hand has them at the bottom, seated or not: one who left mid-hand keeps them over an ordinary seat.
  const L = standing(oval, cardSize, mySeat !== null, hole !== null && hole.handId === state.hand?.handId);
  const textScale = textFit(layoutName, fit.s);
  const count = state.rules.maxSeats;
  const slots = seatSlots(L, count);
  const hand = state.hand;
  const turn = hand?.turn ?? null;
  const bigBlind = parseWeiString(state.rules.bigBlind);
  const amounts: AmountContext = { units: settings.units, bigBlind: state.rules.bigBlind };
  const shownAmount = (wei: string | bigint): string => amountText(wei, amounts).text;
  // The exact TEL value, when the text is in big blinds.
  const exact = (wei: string | bigint): string | undefined => (settings.units === "bb" ? amountText(wei, amounts).title : undefined);
  const slot = (seat: number): number => slotOf(seat, mySeat, count);
  // The result carries the final board. It counts for its own hand too: when the last street and the result arrive together, the held picture misses that street.
  const board = hand && result?.handId !== hand.handId ? hand.board : (result?.board ?? []);
  // The hand just settled: shown until the next hand opens (a new hand id clears the winner badges and the final board).
  const settled = result !== null && (hand === null || hand.handId === result.handId) ? result : null;
  const dealt = holeDealt(hand);
  // My cards stay face up while the hand's result is on the felt, even after the state has dropped the hand.
  const ownHole = hole !== null && ((hand !== null && hole.handId === hand.handId && dealt) || (hand === null && settled !== null && settled.handId === hole.handId)) ? hole : null;
  const heroFolded = mySeat !== null && state.seats.some((s) => s.seat === mySeat && s.folded);
  const allIn = hand !== null && state.seats.some((s) => s.allIn);
  const heroTurn = turn !== null && mySeat === turn.seat;
  const totalMs = state.rules.actionSeconds * 1000;
  // Action tags never show once the result starts (the street's tags are already cleared by the tracker).
  const tags = settled ? undefined : props.actions;
  const stageRef = useRef<HTMLDivElement>(null);
  /** The messages whose bubble made way for a newer one. */
  const gone = useRef(new Set<number>());
  // Once my action arrived there is no clock left to warn of.
  useChoreo(stageRef, props.tracker ?? EMPTY_TRACKER, result, mySeat, heroTurn && turn?.received !== true, settings, {
    seat: (n) => slots.seats[slot(n)] ?? L.pot,
    bet: (n) => slots.bets[slot(n)] ?? L.pot,
    pot: L.pot,
    deck: L.deck,
  }, bigBlind);
  // After the hand: one line per pot (the prototype awards pot by pot), each shown when its chips arrive.
  // Ranking seven cards tries every five of them, so it runs once per result, not on every render.
  const myResultSeat = resultSeatOf(settled, props.username ?? state.seats.find((s) => s.seat === mySeat)?.username ?? null);
  const lines = useMemo(() => (settled ? resultLines(settled, myResultSeat, (wei) => amountText(wei, { units: settings.units, bigBlind: state.rules.bigBlind }).text) : []), [settled, myResultSeat, settings.units, state.rules.bigBlind]);
  const telLines = useMemo(() => (settled && settings.units === "bb" ? resultLines(settled, myResultSeat) : lines), [settled, myResultSeat, settings.units, lines]);
  const winning = useMemo(() => (settled ? winningCards(settled) : null), [settled]);
  const rowPlan = resultRowPlan(L, lines.length, cardSize);
  // The upright phone's box is narrow (the side seats' revealed cards): a line that cannot fit beside "Receipt" takes two lines of its own,
  // from just under the board, ending above the viewer's cards at every card size (with large cards there is no room for the usual 6 px gap).
  const narrow = layoutName === "port";
  const tall = narrow && lines.some((line) => !fitsNarrowLine(line));
  const board5 = boardBox(L, cardSize);
  const tallTop = board5.y + board5.h + 1;
  const potCount = settled ? (readPots(settled)?.length ?? 1) : 1;
  const [linesShown, setLinesShown] = useState(0);
  useEffect(() => {
    if (!settled) {
      setLinesShown(0);
      return;
    }
    const total = lines.length;
    if (potCount < 2 || motionMult() <= 0) {
      setLinesShown(total);
      return;
    }
    setLinesShown(1);
    const timers = Array.from({ length: total - 1 }, (_, k) => setTimeout(() => setLinesShown(k + 2), (k + 1) * POT_STEP_MS * motionMult()));
    return () => timers.forEach(clearTimeout);
  }, [settled?.handId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Pot chips under the pot: only pots still to be awarded and not empty; none once the pot is empty.
  const remainingPots = settled && potCount > 1 ? (readPots(settled) ?? []).slice(linesShown).filter((pot) => parseWeiString(pot.amount) > 0n) : [];
  // Two tags have room beside the pot; with more pots the second one counts the rest.
  const potTags = remainingPots.length > 2 ? remainingPots.slice(0, 1) : remainingPots;
  // The held state is from before the payout: the page empties the pot and fills the winners' stacks itself. data-wei keeps the confirmed values.
  const held = hand !== null && settled !== null ? heldAmounts(settled, linesShown) : null;
  const potWei = hand ? hand.pot : "0";
  const shownPot = held ? held.pot : parseWeiString(potWei);
  const splitPots = allIn && settled === null ? livePots(state.seats.filter((s) => s.inHand).map((s) => ({ committed: parseWeiString(s.committed), folded: s.folded, allIn: s.allIn }))).pots : [];
  const potSplit = potSplitText(splitPots, shownAmount);
  const tilt = layoutName === "land" && count <= 6 && settings.view === "seat";
  // It stays while the hand's result shows, until the next hand opens: the bar of an upright phone never draws the number.
  const namedHand = hand?.handId ?? settled?.handId ?? null;
  const handLine = layoutName === "port" && !props.practice && namedHand !== null ? `Hand ${/^\d+$/.test(namedHand) ? BigInt(namedHand).toLocaleString("en-US") : namedHand}` : null;

  return (
    <div ref={roomRef} className={`tp-room ${styles.room}`}>
      <div
        ref={stageRef}
        className={`tp-stage ${styles.stage} ${layoutName === "land" ? "" : "portrait"} ${layoutName === "short" ? "short" : ""}`}
        data-cs={cardSize}
        data-low={layoutName === "port" && isLowPort(L) ? "true" : undefined}
        data-tight={layoutName === "land" && textScale < TIGHT_FIT ? "true" : undefined}
        data-testid="stage"
        style={{ width: L.w, height: L.h, transform: `translate(${fit.x}px, ${fit.y}px) scale(${fit.s})`, ['--fit' as string]: textScale, ['--read' as string]: layoutName === "port" ? fit.s : undefined }}
      >
        <div className={`tp-table-wrap ${tilt ? "" : "flat"}`} style={{ left: L.table.l, top: L.table.t, width: L.table.w, height: L.table.h }}>
          <div className="tp-table-plane">
            <div className="tp-rail" />
            <div className={`tp-inlay ${settled ? "is-final" : ""}`} />
            <div className="tp-felt">
              <div className="tp-betline" />
              <div className="tp-felt-mark" aria-hidden="true">
                <BrandLockup size={feltMarkPx(fit.s)} />
              </div>
            </div>
          </div>
        </div>
        <div className={`${styles.roomDim} ${bettingClosed(state) ? styles.on : ""}`} aria-hidden="true" />
        <div className={`${styles.pos} ${styles.lamp} ${heroTurn ? styles.on : ""}`} style={place(L.lamp)} aria-hidden="true" />
        <div className={`${styles.pos} ${styles.deck}`} style={place(L.deck)} aria-hidden="true" data-testid="deck">
          <CardFace card={null} />
          <CardFace card={null} />
          <CardFace card={null} />
        </div>
        <div className={`${styles.pos} tp-pot`} style={place(L.pot)}>
          <span className="label">Pot</span>
          <span className={styles.potTotal}>
            {shownPot > 0n ? (
              <span className={styles.potPile}>
                <ChipStack amount={shownPot} bigBlind={bigBlind} />
              </span>
            ) : null}
            <span className="total" data-testid="pot" data-wei={potWei} title={exact(shownPot)}>
              <CountText wei={shownPot.toString()} format={shownAmount} />
            </span>
          </span>
          {potSplit !== null ? (
            <span className={styles.potSplit} data-testid="pot-split" title={settings.units === "bb" ? (potSplitText(splitPots, (wei) => amountText(wei, amounts).title) ?? undefined) : undefined}>
              {potSplit}
            </span>
          ) : null}
        </div>
        {lines.length > 0 || (settled && props.showReceiptChip && props.onOpenReceipt) ? (
          <div className={`${styles.pos} ${styles.resultLines} ${tall ? styles.tall : ""}`} style={{ left: rowPlan.box.x + rowPlan.box.w / 2, top: tall ? tallTop : rowPlan.box.y, maxWidth: rowPlan.box.w }} data-testid="result-line" role="status">
            {(() => {
              // Two lines of one pot take the room of two pot rows, so the other pots are counted beside the name.
              const most = tall ? 1 : rowPlan.shown;
              const shown = lines.slice(0, Math.min(linesShown, most));
              const more = lines.length > most && linesShown >= most ? lines.length - most : 0;
              // The lines left out are pots; the narrow stage says so, as its names have a "+N more" of their own.
              const moreText = more > 0 ? <span className={styles.moreLines}>+{more} {narrow ? (more === 1 ? "pot" : "pots") : "more"}</span> : null;
              const receipt = settled && props.showReceiptChip && props.onOpenReceipt ? (
                <button type="button" className={`tp-btn quiet ${styles.receiptInRow}`} onClick={props.onOpenReceipt} data-testid="receipt-chip">
                  Receipt
                </button>
              ) : null;
              const rows = shown.length > 0 ? shown : [null];
              return rows.map((line, i) => (
                <div key={line ?? "none"} className={styles.resultRow}>
                  {line !== null ? (
                    <p className={`a-rise ${styles.winLine} ${tall ? styles.winTall : ""}`} title={telLines[lines.indexOf(line)]}>
                      <ResultLine line={line} narrow={narrow} noWords={layoutName === "short"} tall={tall ? { beside: moreText, below: receipt } : null} />
                    </p>
                  ) : null}
                  {tall && line !== null ? null : i === rows.length - 1 ? moreText : null}
                  {tall && line !== null ? null : i === rows.length - 1 ? receipt : null}
                </div>
              ));
            })()}
          </div>
        ) : null}
        {layoutName === "land" && remainingPots.length > 0 ? (
          <div className={`${styles.pos} ${styles.potChips}`} style={{ left: remainingPotsBox(L).x, top: remainingPotsBox(L).y }} data-testid="pot-chips">
            {potTags.map((pot, k) => (
              <span key={k} className="tp-tag" title={exact(pot.amount)}>
                Pot {shownAmount(pot.amount)}
              </span>
            ))}
            {remainingPots.length > potTags.length ? <span className="tp-tag">+{remainingPots.length - potTags.length} more</span> : null}
          </div>
        ) : null}
        {hand?.stage === "seeds" ? (
          <div className={`${styles.pos} ${styles.seedRitual}`} style={place(L.deck)} data-testid="seed-ritual" aria-hidden="true">
            {state.seats.filter((s) => s.inHand).map((s, i) => (
              <i key={s.seat} style={{ animationDelay: `${i * 220}ms` }} />
            ))}
          </div>
        ) : null}
        <div className={`${styles.pos} ${styles.board}`} style={place(L.board)} data-testid="board">
          {Array.from({ length: 5 }, (_, i) => {
            const card = board[i];
            return card === undefined ? <span key={`slot${i}`} className="tp-card slot" /> : <CardFace key={`c${card}`} card={card} testId={`board-card-${i}`} win={winning?.has(card)} dim={winning !== null && !winning.has(card)} />;
          })}
        </div>
        {hand?.buttonSeat !== null && hand?.buttonSeat !== undefined ? (
          <span className={`${styles.pos} tp-dealer`} style={place(slots.dealer[slot(hand.buttonSeat)] ?? L.pot)} role="img" aria-label="Dealer button">
            D
          </span>
        ) : null}
        {state.seats.map((s) => {
          const at = slots.bets[slot(s.seat)];
          const bet = parseWeiString(s.streetBet);
          // Once the hand is settled its bets are in the pot, and the winners' tags and cards take their place.
          if (!at || bet <= 0n || settled) return null;
          return (
            <div key={`bet${s.seat}`} className={`${styles.pos} tp-bet a-rise ${slots.side[slot(s.seat)] === "r" ? "rev" : ""}`} style={place(at)}>
              <ChipStack amount={bet} bigBlind={bigBlind} />
              <span className="amt" data-testid={`seat-${s.seat}-bet`} title={exact(bet)}>
                {shownAmount(bet)}
              </span>
            </div>
          );
        })}
        {Array.from({ length: count }, (_, seatNo) => {
          const seat = state.seats.find((s) => s.seat === seatNo);
          const k = slot(seatNo);
          const isTurn = turn?.seat === seatNo;
          const remaining = isTurn && turn && !props.practice ? turnDeadlineMs(turn) - nowMs : null;
          // The result's row of this seat is another player's: nothing of it shows here.
          const taken = settled !== null && takenSince(settled, state.seats, seatNo);
          const outcome = settled && seat && !taken ? seatOutcome(settled, seatNo) : null;
          const at = slots.seats[k] ?? L.pot;
          const side = slots.side[k] ?? "c";
          const reveal = taken ? null : revealOf(state, settled, seatNo, mySeat, winning);
          const paid = taken ? undefined : held?.paid.get(seatNo);
          return (
            <SeatView
              key={seatNo}
              seatNo={seatNo}
              at={at}
              side={side}
              revealShift={revealShift(L, at, side, cardSize, textScale)}
              seat={seat}
              isHero={mySeat === seatNo}
              isTurn={isTurn}
              untimed={props.practice}
              deadlineMs={isTurn && turn && !props.practice ? turnDeadlineMs(turn) : null}
              totalMs={totalMs}
              clockLow={remaining !== null && remaining <= LOW_CLOCK_MS}
              pendingBuyIn={state.pending.some((p) => p.kind === "buyIn" && p.seat === seatNo)}
              sitting={props.sitting === seatNo}
              seconds={remaining === null ? null : Math.ceil(remaining / 1000)}
              received={isTurn && turn?.received === true}
              pendingLeave={seat ? state.pending.some((p) => p.kind === "leave" && p.username === seat.username) || (props.leaving === true && mySeat === seatNo) : false}
              canSit={props.canSit}
              take={props.takeSeats?.includes(seatNo)}
              held={props.heldSeats?.includes(seatNo)}
              heldName={props.bustHeld?.find((h) => h.seat === seatNo)?.username}
              kept={state.bots?.seats.includes(seatNo)}
              keyPending={props.keyPending}
              minBuyIn={state.rules.minBuyIn}
              won={outcome?.kind === "won" ? outcome.amount.toString() : null}
              returned={outcome?.kind === "returned" ? outcome.amount.toString() : null}
              amounts={amounts}
              onSit={props.onSit}
              onEmpty={props.onEmptySeat}
              onBotMenu={props.onBotMenu}
              onSeatMenu={props.onSeatMenu}
              action={tags?.[seatNo] ?? null}
              pendingAction={mySeat === seatNo ? props.pendingAction : undefined}
              tagPlace={tagPlace(L, at, side, mySeat === seatNo)}
              tagAnchor={mySeat === seatNo ? undefined : tagAnchor(L, at, side, cardSize, textScale, reveal !== null)}
              shortTags={layoutName !== "land"}
              shownStack={seat && paid !== undefined ? (parseWeiString(seat.stack) + paid).toString() : undefined}
              reveal={reveal}
              mucked={seatNo !== mySeat && !taken && muckedAt(settled, seatNo)}
              dealt={dealt}
            />
          );
        })}
        {layoutName === "land" && props.tracker ? (
          <div style={{ position: "absolute", left: compactLogBox(L).x, top: compactLogBox(L).y, width: compactLogBox(L).w, height: compactLogBox(L).h }} className={styles.compactDock}>
            <CompactLog tracker={props.logTracker ?? props.tracker} amounts={amounts} />
          </div>
        ) : null}
        {layoutName === "land" && props.chat && count <= CHAT_DOCK_MAX_SEATS ? (
          <div className={chatStyles.feltBox} style={{ left: chatDockBox(L).x, top: chatDockBox(L).y, width: chatDockBox(L).w, height: chatDockBox(L).h }}>
            <FeltChat {...props.chat} />
          </div>
        ) : null}
        {(() => {
          const open = props.onOpenChat;
          if (!open) return null;
          const bubbles = state.seats.flatMap((s) => {
            const said = props.speech?.get(s.username);
            if (!said || gone.current.has(said.id)) return [];
            const at = slots.seats[slot(s.seat)] ?? L.pot;
            const side = slots.side[slot(s.seat)] ?? "c";
            if (!(settled && takenSince(settled, state.seats, s.seat)) && revealOf(state, settled, s.seat, mySeat, null) !== null && bubbleOverRevealed(L, at, side, cardSize, textScale, slots.seats, fit.s)) return [];
            return [{ id: said.id, box: bubbleBox(L, at, side, mySeat === s.seat, textScale, slots.seats, [...said.text].length, fit.s, cardSize), seat: s.seat, said, at, side }];
          });
          // Where two would lie on each other the older one goes, and stays gone: its line is in the chat.
          bubblesUnder(bubbles).forEach((id) => gone.current.add(id));
          return bubbles.map(({ id, seat, said, at, side }) => (gone.current.has(id) ? null : <SpeechBubble key={`speech${id}`} message={said} layout={L} at={at} side={side} isHero={mySeat === seat} seatNo={seat} fit={textScale} seats={slots.seats} read={fit.s} cs={cardSize} onOpen={open} />));
        })()}
        {/* An upright phone's felt names the live hand while the viewer holds no cards (the Receipt tab has the number). A practice hand is on no chain, so it has no such line. */}
        {handLine !== null && !ownHole ? (
          <p className={`${styles.pos} ${styles.feltHand}`} style={place(L.hero)} data-testid="felt-hand">
            {handLine}{" "}
            <br />
            recorded on chain
          </p>
        ) : null}
        {ownHole ? (
          <div className={`${styles.pos} ${styles.heroHand}`} style={place(L.hero)} data-testid="own-hole" data-check={props.practice ? undefined : (commitment ?? "pending")}>
            {props.choice}
            <div className={styles.heroCards}>
              {ownHole.cards.map((c, i) => (
                <CardFace key={c} card={c} win={winning?.has(c)} dim={heroFolded || (winning !== null && !winning.has(c))} style={HERO_CARD_STYLES[i]} />
              ))}
            </div>
            {props.practice ? null : commitment === "mismatch" ? (
              <p className={styles.commitBad} role="alert" data-testid="commitment-warning">
                Warning: these cards do not match the commitment posted on chain for this hand. Do not trust this hand; leave or void it.
              </p>
            ) : commitment === "match" ? (
              // A match asks for nothing: a mark beside the cards, which says so when it is hovered, focused or tapped.
              <span className={styles.chainMark} data-testid="commitment-ok">
                <Disclosure
                  name="chain"
                  label="Cards match chain"
                  className={styles.chainButton}
                  hover
                  portal
                  above
                  body={
                    <>
                      <strong>Cards match chain.</strong> Your cards match the commitment posted on chain for this hand.
                    </>
                  }
                >
                  <span className="sr-only">Cards match chain</span>
                  <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 13l4 4L19 7" />
                  </svg>
                </Disclosure>
              </span>
            ) : commitment === "unavailable" && layoutName === "port" ? (
              <span className={`${styles.chainMark} ${styles.chainUnknown}`} data-testid="commitment-unknown">
                <Disclosure
                  name="chain"
                  label="Chain check unavailable"
                  className={styles.chainButton}
                  hover
                  portal
                  above
                  body={
                    <>
                      <strong>Chain check unavailable.</strong> Could not read the posted commitment from the chain.
                    </>
                  }
                >
                  <span className="sr-only">Chain check unavailable</span>
                  <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                    <path d="M12 5v9M12 19v0.01" />
                  </svg>
                </Disclosure>
              </span>
            ) : commitment === "unavailable" ? (
              <p className={`tp-tag ${styles.commit}`} data-testid="commitment-unknown" title="Could not read the posted commitment from the chain.">
                Chain check unavailable
              </p>
            ) : (
              // Still checking: nothing is drawn, so nothing can be read as checked. A screen reader is told.
              <span className="sr-only" data-testid="commitment-unknown">Checking chain...</span>
            )}
          </div>
        ) : props.choice ? (
          <div className={`${styles.pos} ${styles.heroHand}`} style={place(L.hero)} data-testid="own-hole">
            {props.choice}
          </div>
        ) : null}
      </div>
    </div>
  );
}

