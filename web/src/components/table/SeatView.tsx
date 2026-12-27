import type { PublicSeatView } from "@telcoinpoker/shared";
import { memo, type CSSProperties } from "react";
import { CountryFlag } from "../CountryFlag";
import { amountText, exactText, type AmountContext } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import { tagLabel, type ActionTag } from "../../lib/table/actionLog";
import { TAG_GAP, type Point, type Side, type TagAnchor, type TagPlace } from "../../lib/table/layout";
import { sameValue } from "../../lib/table/sameValue";
import type { TableCards } from "../../lib/table/shownCards";
import { clockText } from "../../lib/table/topBarInfo";
import { CountText } from "./CountText";
import { CardFace } from "./CardFace";
import { Portrait } from "./Portrait";
import { useTurnClock } from "./turnClock";
import { BotTag } from "../BotTag";
import styles from "./Table.module.css";

const RING_LENGTH = 207.3;
const SeatFlag = memo(CountryFlag);
const IN_TEL: AmountContext = { units: "tel", bigBlind: 0n };

export interface SeatViewProps {
  seatNo: number;
  at: Point;
  side: Side;
  seat: PublicSeatView | undefined;
  isHero: boolean;
  isTurn: boolean;
  /** When this seat's action clock ends (wall-clock ms), or null. With `totalMs` the ring runs by itself and needs no `clock`. */
  deadlineMs?: number | null;
  /** No turn has a time limit (the practice table): the viewer's "YOUR TURN" chip shows without a countdown. */
  untimed?: boolean;
  /** The full length of the action clock. */
  totalMs?: number;
  /** Share of the action clock left (0 to 1) while it is this seat's turn: moves the ring in steps when there is no `deadlineMs`. */
  clock?: number | null;
  clockLow: boolean;
  pendingBuyIn: boolean;
  /** The player pressed Sit here for this seat and the table has not shown them seated yet. */
  sitting?: boolean;
  /** Whole seconds left on the action clock while it is this seat's turn. */
  seconds?: number | null;
  /** The server holds this seat's action for its turn: the clock stops and the seat says so. */
  received?: boolean;
  pendingLeave: boolean;
  canSit: boolean;
  /** The bot in this seat can be asked to leave for the viewer. */
  take?: boolean;
  /** The free seat is kept for another player. */
  held?: boolean;
  /** The player who ran out of chips and is still deciding: shown at the seat, not as leaving. */
  heldName?: string;
  /** The free seat is kept for a house bot the players voted in. */
  kept?: boolean;
  keyPending?: boolean;
  minBuyIn: string;
  /** What the seat won in the hand just settled, as wei text, or null. */
  won: string | null;
  /** What came back to the seat because nobody called it, as wei text, when it won no pot. */
  returned?: string | null;
  /** The units the player chose for amounts on the table. */
  amounts?: AmountContext;
  onSit: (seatNo: number) => void;
  /** A tap on an empty seat that cannot be sat in yet: it leads to the step that comes first. Absent for a player with a seat. */
  onEmpty?: (seatNo: number) => void;
  /** A right-click on a bot's seat, at these window coordinates. Absent when the table has no votes. */
  onBotMenu?: (seatNo: number, x: number, y: number) => void;
  /** A right-click on a free seat, at these window coordinates. Absent at a table without house bots. */
  onSeatMenu?: (seatNo: number, x: number, y: number) => void;
  /** Shift (stage px) that keeps the revealed cards inside the stage; see `revealShift`. */
  revealShift?: readonly [number, number];
  /** The seat's last action on this street (derived from consecutive states); stays until the next street. */
  action?: ActionTag | null;
  /** My own action that was sent and is not confirmed yet; it takes the place of the tag above. */
  pendingAction?: ActionTag | null;
  /** Where the seat's tags hang; see `tagPlace`. */
  tagPlace?: TagPlace;
  /** Keeps the tags clear of the cards at the seat; see `tagAnchor`. */
  tagAnchor?: TagAnchor;
  /** The narrow stage has no room for an amount in the tag; the chips beside the seat carry it. */
  shortTags?: boolean;
  /** The stack to show while the finished hand is held (stack plus payout, wei); `data-wei` keeps the confirmed stack. */
  shownStack?: string;
  /**
   * The seat's hole cards that lie face up: tabled in an all-in, or shown once the hand settled. A null card is still face down.
   * `lit` names the winning cards; null when no hand was ranked.
   */
  reveal?: { handId: string; cards: TableCards; lit?: readonly number[] | null } | null;
  /** The seat went to the end of the settled hand and its cards were not shown. */
  mucked?: boolean;
  /** False until the hole cards of this hand are dealt: no backs lie at the seat yet. */
  dealt?: boolean;
}

const actionClass = (kind: ActionTag["kind"]): string => (kind === "raise" || kind === "bet" ? "raise" : kind === "allin" ? "allin" : kind === "call" ? "call" : "check");
const SHORT_TAG: Record<ActionTag["kind"], string> = { fold: "Fold", check: "Check", call: "Call", bet: "Bet", raise: "Raise", allin: "All in", sb: "SB", bb: "BB" };
/** The blinds never repeat their amount: the chips beside the seat show it. */
const tagText = (tag: ActionTag, short: boolean, amounts: AmountContext): string => (short || tag.kind === "sb" || tag.kind === "bb" ? SHORT_TAG[tag.kind] : amounts.units === "bb" ? tagLabel(tag, (wei) => amountText(wei, amounts).text) : tag.text);

function tagStyle(anchor: TagAnchor | undefined): CSSProperties | undefined {
  if (anchor?.edge === "right") return { left: "auto", right: anchor.inset, translate: "none", alignItems: "flex-end" };
  if (anchor?.edge === "left") return { left: anchor.inset, translate: "none", alignItems: "flex-start" };
  return anchor && anchor.lift > 0 ? { bottom: `calc(100% + ${TAG_GAP + anchor.lift}px)` } : undefined;
}

function Ring({ clock, low }: { clock: number | null; low: boolean }) {
  const offset = RING_LENGTH * (1 - Math.max(0, Math.min(1, clock ?? 0)));
  return (
    <svg className="ring" viewBox="0 0 72 72" aria-hidden="true" style={{ opacity: clock === null ? 0 : 1 }}>
      <circle className="trk" cx="36" cy="36" r="33" />
      <circle className={`bar ${low ? "low" : ""}`} cx="36" cy="36" r="33" strokeDasharray={RING_LENGTH} strokeDashoffset={offset} />
    </svg>
  );
}

/**
 * The ring of a running clock: one CSS animation as long as the whole clock, started in the past by the time already used,
 * so it needs no render while it runs. Two half rings turn out of sight one after the other, because a rotation is all it
 * may animate. The parent gives it a new key for a new deadline, which starts it again.
 */
function DrainRing({ deadlineMs, totalMs, low }: { deadlineMs: number; totalMs: number; low: boolean }) {
  const clock = useTurnClock(deadlineMs, totalMs);
  return (
    <>
      <svg className="ring" viewBox="0 0 72 72" aria-hidden="true">
        <circle className="trk" cx="36" cy="36" r="33" />
      </svg>
      <span className={`tp-drain ${low ? "low" : ""}`} style={clock} aria-hidden="true">
        <span>
          <svg viewBox="0 0 72 72">
            <path d="M36 3a33 33 0 0 1 0 66" />
          </svg>
        </span>
        <span>
          <svg viewBox="0 0 72 72">
            <path d="M36 69a33 33 0 0 1 0-66" />
          </svg>
        </span>
      </span>
    </>
  );
}

export const SeatView = memo(function SeatView(p: SeatViewProps) {
  const { seat } = p;
  const outcome = p.won ? { won: true, wei: p.won } : p.returned ? { won: false, wei: p.returned } : null;
  const mucked = p.mucked === true && outcome?.won !== true;
  const live = seat !== undefined && seat.inHand && !seat.folded && p.dealt !== false && !mucked;
  const lit = p.reveal?.lit ?? null;
  // One tag for what the seat did: "All in" replaces a blind that took the last chips.
  const action = p.action && p.action.kind !== "fold" && (!seat?.allIn || p.action.kind === "allin") ? p.action : null;
  const pending = p.pendingAction ?? null;
  const amounts = p.amounts ?? IN_TEL;
  const inBb = amounts.units === "bb";
  const shownAmount = (wei: string): string => amountText(wei, amounts).text;
  // The exact TEL value, when the text is in big blinds.
  const exact = (wei: string): string | undefined => (inBb ? amountText(wei, amounts).title : undefined);
  const leaving = seat !== undefined && (seat.leaving || p.pendingLeave);
  // The top seat has the pot under its one row of tags, so there the leave gives way to what the seat did.
  const leavingHidden = p.side === "t" && seat !== undefined && (seat.folded || action !== null || seat.allIn || outcome !== null);
  const menu = seat ? (seat.bot ? p.onBotMenu : undefined) : !p.sitting && !p.pendingBuyIn && !p.kept && !p.held ? p.onSeatMenu : undefined;
  const classes = ["tp-seat", p.isHero ? "is-hero" : "", seat ? "" : "is-empty", seat?.folded ? "is-folded" : "", p.won ? "is-winner" : "", p.isTurn ? "is-acting a-turn" : ""];
  return (
    <div
      className={classes.join(" ")}
      style={{ left: p.at[0], top: p.at[1] }}
      data-side={p.side}
      data-testid={`seat-${p.seatNo}`}
      data-mine={p.isHero ? "true" : "false"}
      data-turn={p.isTurn ? "true" : "false"}
      onContextMenu={
        menu
          ? (e) => {
              e.preventDefault();
              menu(p.seatNo, e.clientX, e.clientY);
            }
          : undefined
      }
    >
      {p.reveal && !p.isHero ? (
        <div className={`${styles.cardsBox} ${styles.revealBox}`} data-testid={`seat-${p.seatNo}-cards`} style={p.revealShift ? { translate: `${p.revealShift[0]}px ${p.revealShift[1]}px` } : undefined}>
          <div className={`${styles.cardsRow} ${styles.cardsRowRevealed}`} data-testid={`seat-${p.seatNo}-revealed`}>
            {p.reveal.cards.map((c, i) => (
              <CardFace key={i} card={c} revealedHand={p.reveal?.handId} win={c !== null && lit?.includes(c)} dim={c !== null && lit !== null && !lit.includes(c)} />
            ))}
          </div>
        </div>
      ) : live && !p.isHero ? (
        <div className={styles.cardsBox} data-testid={`seat-${p.seatNo}-cards`}>
          <div className={styles.cardsRow}>
            <CardFace card={null} />
            <CardFace card={null} />
          </div>
        </div>
      ) : null}
      {seat ? (
        <>
          <div className="tp-avatar">
            <Portrait name={seat.username} code={seat.portrait} />
            {p.received ? <Ring clock={null} low={false} /> : p.deadlineMs != null && p.totalMs ? <DrainRing key={`${p.deadlineMs}:${p.totalMs}`} deadlineMs={p.deadlineMs} totalMs={p.totalMs} low={p.clockLow} /> : <Ring clock={p.clock ?? null} low={p.clockLow} />}
            {!p.isHero && p.isTurn && p.seconds != null ? (
              <span className={`${styles.count} ${p.clockLow && !p.received ? styles.countLow : ""}`} data-testid={`seat-${p.seatNo}-seconds`} data-received={p.received ? "true" : undefined} aria-hidden="true">
                {/* A mark, not the word: the pill must stay as narrow as two digits, or it covers the flag. */}
                {p.received ? "✓" : p.seconds}
              </span>
            ) : null}
            <span className={styles.flagSlot}>
              <SeatFlag code={seat.country} />
            </span>
            {seat.bot ? (
              // The phone plate is too narrow for a name and the tag in one row; the stylesheet shows one of the two.
              <span className={styles.botBadge} aria-hidden="true">
                <BotTag testId={`seat-${p.seatNo}-bot-badge`} />
              </span>
            ) : null}
          </div>
          <div className="tp-plate" data-testid={`seat-${p.seatNo}-plate`}>
            <div className={seat.bot ? `name ${styles.botName}` : "name"}>
              {seat.bot ? <span className={styles.botNameText} title={seat.username}>{seat.username}</span> : seat.username}
              {p.isHero ? <span className="c-3"> · you</span> : null}
              {seat.bot ? (
                <span className={styles.botRowTag}>
                  <BotTag testId={`seat-${p.seatNo}-bot`} />
                </span>
              ) : null}
            </div>
            <div className="stack">
              <span data-testid={`seat-${p.seatNo}-stack`} data-wei={seat.stack} title={exact(p.shownStack ?? seat.stack)}>
                <CountText wei={p.shownStack ?? seat.stack} format={shownAmount} />
                {inBb ? null : <span className={styles.unit}> {unitName()}</span>}
              </span>
            </div>
            {p.isHero && p.isTurn && (p.seconds != null || p.untimed) ? (
              <span className={styles.heroTurn} data-testid="hero-turn" data-received={p.received ? "true" : undefined}>
                {p.received ? (
                  "Acted"
                ) : (
                  <>
                    YOUR TURN
                    {p.seconds != null ? <time data-testid="hero-clock">{clockText(p.seconds)}</time> : null}
                  </>
                )}
              </span>
            ) : null}
            {p.take && seat.bot ? (
              <button type="button" className={`tp-btn small sit ${styles.takeSeat}`} onClick={() => p.onSit(p.seatNo)} disabled={p.keyPending} data-testid="take-seat-button" aria-label={`Take this seat, seat ${p.seatNo + 1}`}>
                Take this seat
              </button>
            ) : null}
          </div>
          <div className={styles.tagSlot} data-place={p.tagPlace ?? "below"} style={tagStyle(p.tagAnchor)}>
            <div className={styles.tagRow}>
              {seat.folded ? <span className="tp-act fold a-rise">Fold<span className="sr-only">ed</span></span> : pending ? <span className={`tp-act ${pending.kind === "fold" ? "fold" : actionClass(pending.kind)} is-pending`} data-testid={`seat-${p.seatNo}-action-pending`} data-kind={pending.kind} key="pending"><span className="tp-spinner" aria-hidden="true" />{tagText(pending, p.shortTags === true, amounts)}<span className="sr-only">, sent</span></span> : action ? <span className={`tp-act ${actionClass(action.kind)} a-rise`} data-testid={`seat-${p.seatNo}-action`} data-kind={action.kind} key={action.text}>{tagText(action, p.shortTags === true, amounts)}</span> : null}
              {/* What the hand paid takes the place of "All in", which stays for screen readers. */}
              {seat.allIn && action === null ? <span className={outcome ? "sr-only" : "tp-act allin a-rise"}>All in</span> : null}
              {outcome ? <span className={`tp-act ${outcome.won ? "win" : "returned"} a-rise`} title={outcome.won ? exact(outcome.wei) : `Uncalled bet returned: ${exact(outcome.wei) ?? shownAmount(outcome.wei)}`}>{/* One child, so the flex tag wraps as text on the narrow stage. */}<span>{outcome.won ? "Won" : <>Uncalled<span className="sr-only"> bet returned</span></>} {shownAmount(outcome.wei)}</span></span> : null}
              {mucked && outcome === null && !seat.folded ? <span className="tp-act fold a-rise" data-testid={`seat-${p.seatNo}-mucked`}>Muck<span className="sr-only">ed</span></span> : null}
            </div>
            {leaving ? <span className={leavingHidden ? "sr-only" : "tp-act a-rise"}>Leaving<span className="sr-only"> after this hand</span></span> : null}
          </div>
        </>
      ) : p.heldName ? (
        <>
          <div className="tp-avatar">
            <Portrait name={p.heldName} />
          </div>
          <div className="tp-plate" data-testid={`seat-${p.seatNo}-plate`}>
            <div className="name" data-testid={`seat-${p.seatNo}-held`}>
              {p.heldName}
              <span className="sr-only"> is still at the table, out of chips</span>
            </div>
            <div className="stack">
              <span data-testid={`seat-${p.seatNo}-stack`} data-wei="0">
                <CountText wei="0" format={shownAmount} />
                {inBb ? null : <span className={styles.unit}> {unitName()}</span>}
              </span>
            </div>
          </div>
        </>
      ) : !p.sitting && !p.pendingBuyIn && !p.kept && !p.canSit ? (
        // Nothing to sit in here yet, so the seat is only a faint ring; it stands in for the plate in the layout check.
        p.onEmpty && !p.held ? (
          // The tap area is larger than a small ring, so it lies over it and not inside it.
          <div className={styles.emptyRing}>
            <div className="tp-avatar is-ring" data-testid={`seat-${p.seatNo}-plate`} />
            <button type="button" className={styles.emptyTap} aria-label={`Seat ${p.seatNo + 1}, empty`} onClick={() => p.onEmpty?.(p.seatNo)} data-testid={`empty-seat-${p.seatNo}`} />
          </div>
        ) : (
          <div className="tp-avatar is-ring" role="img" aria-label={`Seat ${p.seatNo + 1}, empty`} data-testid={`seat-${p.seatNo}-plate`} />
        )
      ) : (
        <>
          <div className="tp-plate" data-testid={`seat-${p.seatNo}-plate`}>
            {p.sitting ? (
              <div className="name" data-testid={`seat-${p.seatNo}-sitting`} role="status">
                <span className="tp-spinner" aria-hidden="true" /> Sitting…
              </div>
            ) : p.pendingBuyIn ? (
              <div className="name" data-testid={`seat-${p.seatNo}-pending`}>
                <span className="tp-spinner" aria-hidden="true" /> Joining…
              </div>
            ) : p.kept ? (
              <div className={`name ${styles.keptText}`} data-testid={`seat-${p.seatNo}-kept`}>
                Kept for a bot<span className="sr-only">, seat {p.seatNo + 1}</span>
              </div>
            ) : p.heldName ? (
              <div className="name" data-testid={`seat-${p.seatNo}-held`}>
                {p.heldName}
                <span className="sr-only"> is still at the table, out of chips, seat {p.seatNo + 1}</span>
              </div>
            ) : p.held ? (
              <div className="name" data-testid={`seat-${p.seatNo}-held`}>
                Held<span className="sr-only"> for another player, seat {p.seatNo + 1}</span>
              </div>
            ) : (
              <>
                <button type="button" className="tp-btn small sit" onClick={() => p.onSit(p.seatNo)} disabled={p.keyPending} data-testid={`sit-here-${p.seatNo}`}>
                  Sit here
                </button>
                <div className="t-small c-3" title={exact(p.minBuyIn)}>{p.shortTags ? "Min" : "Min buy-in"} {inBb ? shownAmount(p.minBuyIn) : exactText(p.minBuyIn)}</div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}, sameValue);
