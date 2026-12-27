import type { PublicTableState, TableStatus } from "@telcoinpoker/shared";
import Link from "next/link";
import { useRef, type ReactNode } from "react";
import { unitText } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import { feeText } from "../../lib/table/fee";
import { BarStatus, FULL_BAR_PX, useWindowAtLeast, type BarStatusProps } from "./BarStatus";
import { InviteAction } from "./InviteFriend";
import { MuteButton } from "./MuteButton";
import { ChatBadge, ChatIcon } from "../chat/ChatGlance";
import styles from "./Table.module.css";
import { Term } from "./Term";

const HAND_DIGITS_SHOWN = 6;
/** The words feeText() starts with: the part of it that is pressable. */
const FEE_WORDS = "Hand fee";

const STATUS_WORDS: Record<Exclude<TableStatus, "running">, string> = {
  starting: "Table opening",
  idle: "Waiting for players",
  halted: "Table halted",
  stopped: "Table closed",
};

const statusWords = (status: TableStatus, handLive: boolean): string => (status === "running" ? (handLive ? "Hand in play" : "Between hands") : STATUS_WORDS[status]);

export interface TopBarProps extends BarStatusProps {
  tableId: number;
  /** What people call the table, when that is not its id. */
  number?: number;
  state: PublicTableState | null;
  seated: boolean;
  /** Whether what the drawer button opens is showing: the cashier, or on a narrow screen the drawer on any tab. */
  drawerOpen: boolean;
  /** Called with the state the drawer should end in: open (true) or closed (false). */
  onToggleDrawer: (open: boolean) => void;
  onLeave: () => void;
  onOpenSettings?: () => void;
  /** The chat button on a full bar, and the mark of unread messages. Null without a chat. */
  chat?: { open: boolean; unread: number; onToggle: () => void } | null;
  muted?: boolean;
  onToggleMuted?: () => void;
  /** Beside the table name: the help link and the connection. */
  notes?: ReactNode;
  /** The shown hand is over and its result is on the table: the status reads "Between hands", not "Hand in play". */
  resultShowing?: boolean;
  /** An upright phone: the lobby balance stands in the Cashier button, and the menu and chat are PhoneCorners on the felt, not in the bar. */
  phone?: boolean;
  onOpenCashier?: () => void;
  /** False where there is no such table to invite to. */
  invite?: boolean;
}

export const chatLabel =(unread: number): string => `Chat${unread === 0 ? "" : `, ${unread} unread`}`;

/** The button that opens and closes the drawer. */
function DrawerToggle({ open, onToggle, className, label, children }: { open: boolean; onToggle: (open: boolean) => void; className: string; label?: string; children: ReactNode }) {
  // The target of a toggle press is decided when the press starts, so an effect that flips the drawer before the click lands cannot undo it.
  const gesture = useRef<boolean | null>(null);
  return (
    <button type="button" className={className} aria-label={label} onPointerDown={() => { gesture.current = !open; }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") gesture.current = !open; }} onClick={() => { onToggle(gesture.current ?? !open); gesture.current = null; }} aria-expanded={open} aria-controls="table-drawer" data-testid="toggle-drawer">
      {children}
    </button>
  );
}

export const MenuIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M4 7h16M4 12h16M4 17h16" />
  </svg>
);

/** An upright phone's Chat and Menu buttons, on the top corners of the felt's room. */
export function PhoneCorners({ drawerOpen, onToggleDrawer, chat = null }: Pick<TopBarProps, "drawerOpen" | "onToggleDrawer" | "chat">) {
  return (
    <>
      {chat ? (
        <button type="button" className={`${styles.corner} ${styles.cornerLeft}`} onClick={chat.onToggle} aria-label={chatLabel(chat.unread)} aria-expanded={chat.open} aria-controls="table-drawer" data-hotkeys="off" data-testid="open-chat">
          <span className={styles.chatIcon}>
            <ChatIcon size={18} />
            <ChatBadge count={chat.unread} />
          </span>
          Chat
        </button>
      ) : null}
      <DrawerToggle open={drawerOpen} onToggle={onToggleDrawer} className={`${styles.corner} ${styles.cornerRight}`} label="Table menu">
        <MenuIcon />
        Menu
      </DrawerToggle>
    </>
  );
}

/** The one bar of the table page: back, table name and stakes on the left; account, key, balance, cashier, settings and Leave table on the right (UI-DESIGN 5.6). */
export function TopBar({ tableId, number = tableId, state, seated, drawerOpen, onToggleDrawer, onLeave, onOpenSettings, chat = null, muted = false, onToggleMuted, notes = null, resultShowing = false, phone = false, onOpenCashier, invite = true, ...status }: TopBarProps) {
  const hand = state?.hand ?? null;
  const fee = feeText(state?.rules);
  const full = useWindowAtLeast(FULL_BAR_PX);
  const unread = chat?.unread ?? 0;
  const name = <h1 className={styles.tableName}>Table {number}</h1>;
  // An upright phone's second line: the stakes while a hand is in play, and otherwise the status in words.
  const inPlay = state?.status === "running" && hand !== null && !resultShowing;
  const said = phone && state !== null && !inPlay;
  return (
    <header className={styles.topBar} data-testid="top-bar">
      <Link href="/#tables" className={`tp-iconbtn ${styles.backLink}`} aria-label="Back to the tables" data-testid="back-link">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M15 5l-7 7 7 7" />
        </svg>
      </Link>
      <div className={styles.topTitle}>
        <div className={styles.titleLine}>
          {name}
          <div className={styles.notes}>{notes}</div>
        </div>
        <div className={`t-small c-3 ${styles.metaRow}`}>
          {/* The head (blinds, fee) never shrinks: a price the player must read before sitting is never the part that is cut. */}
          <span className={styles.metaHead} data-testid="table-meta-head">
            {/* Seated on an upright phone there is no width for the stakes beside a status, so the status stands alone. */}
            {state && !(said && seated) ? (
              <>
                {phone ? null : <span className={styles.metaGame}>{`No-limit hold'em · ${state.rules.maxSeats} seats · `}</span>}
                <Term id="blinds" hit="down">{`${unitText(state.rules.smallBlind)} / ${unitText(state.rules.bigBlind)} ${unitName()}`}</Term>
              </>
            ) : null}
            {/* A seated upright phone's second line is the stakes alone; whoever has yet to sit still reads the fee. */}
            {fee && !(phone && seated) ? (
              <>
                {" · "}
                <span data-testid="hand-fee">
                  <Term id="hand-fee" hit="down">{FEE_WORDS}</Term>
                  {fee.slice(FEE_WORDS.length)}
                </span>
              </>
            ) : null}
          </span>
          {/* On an upright phone the felt tells the hand's number: here it is read out, not drawn, and so is "Hand in play". */}
          <span className={phone ? (said ? styles.metaSaid : "sr-only") : styles.metaTail} data-testid="table-meta-tail">
            {hand ? (
              <span title={`Hand ${hand.handId}`} className={said ? "sr-only" : undefined}>
                {" · Hand #"}
                <span className="sr-only" data-testid="hand-number">{hand.handId}</span>
                <span aria-hidden="true">{hand.handId.slice(-HAND_DIGITS_SHOWN)}</span>
              </span>
            ) : (
              <span className="sr-only" data-testid="hand-number">none</span>
            )}
            {state ? (
              <>
                {said ? <span className="sr-only">{" · "}</span> : " · "}
                <span data-testid="table-status">{statusWords(state.status, hand !== null && !resultShowing)}</span>
              </>
            ) : null}
          </span>
        </div>
      </div>
      <div className={styles.topRight}>
        {full ? <BarStatus {...status} /> : null}
        {phone ? (
          status.me?.profile && onOpenCashier ? (
            <button type="button" className={`tp-btn small quiet ${styles.cashierBtn}`} onClick={onOpenCashier} data-testid="open-cashier">
              Cashier
              {status.lobby !== null ? (
                <span className={styles.barLobby} title="Lobby balance" data-testid="bar-lobby-balance">
                  <span className="sr-only">Lobby </span>
                  {unitText(status.lobby)}
                </span>
              ) : null}
            </button>
          ) : null
        ) : (
          <DrawerToggle open={drawerOpen} onToggle={onToggleDrawer} className={full ? "tp-btn small" : `tp-iconbtn ${styles.menuBtn}`} label={full ? undefined : "Table menu"}>
            {full ? "Cashier" : <MenuIcon />}
          </DrawerToggle>
        )}
        {chat && !phone ? (
          <button type="button" className={`${full ? "tp-btn small quiet" : "tp-iconbtn"} ${styles.chatBtn}`} onClick={chat.onToggle} aria-label={chatLabel(unread)}aria-expanded={chat.open} aria-controls="table-drawer" data-hotkeys="off" data-testid="open-chat">
            <span className={styles.chatIcon}>
              <ChatIcon size={full ? 16 : 18} />
              <ChatBadge count={unread} />
            </span>
          </button>
        ) : null}
        {invite && full && !phone ? <InviteAction table={tableId} testId="topbar-invite" className="tp-btn small quiet" /> : null}
        {full && onToggleMuted ? <MuteButton muted={muted} onToggle={onToggleMuted} /> : null}
        {full && onOpenSettings ? (
          <button type="button" className="tp-btn small quiet" onClick={onOpenSettings} aria-label="Table settings" data-testid="open-settings">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
              <circle cx="16" cy="7" r="2" />
              <circle cx="8" cy="17" r="2" />
            </svg>
          </button>
        ) : null}
        {seated ? (
          <>
            {phone ? null : <span className={styles.sep} aria-hidden="true" />}
            <button type="button" className="tp-btn small quiet" onClick={onLeave} data-exit="enabled" data-testid="leave-table">
              Leave table
            </button>
          </>
        ) : null}
      </div>
    </header>
  );
}
