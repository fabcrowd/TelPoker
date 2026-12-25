"use client";

import type { LastVoteView, Motion, PublicTableState, VotesView, VoteView } from "@telcoinpoker/shared";
import { useEffect, useRef, useState } from "react";
import { exactText } from "../../lib/table/amounts";
import { useLocalNow } from "../../lib/table/useLocalNow";
import { BotTag } from "../BotTag";
import styles from "./Votes.module.css";

const RESULT_MS = 8_000;
const MENU_WIDTH = 248;
const MENU_HEIGHT = 64;
const NOT_SEATED_TEXT = "Take a seat to vote.";
const VOTE_RUNNING_TEXT = "Another vote is running.";
const ALL_BOTS_TEXT = "Every bot of this table is already joining.";

/** The table's votes with a vote to add a bot, which the server sends in fields of its own, in the place of any other. */
export function allVotes(votes: VotesView): VotesView {
  return { ...votes, open: votes.addOpen ?? votes.open, last: votes.addLast ?? votes.last };
}

/** Why this player cannot start a vote now, or null. */
export function startRefusal(votes: VotesView, seated: boolean): string | null {
  if (!seated) return NOT_SEATED_TEXT;
  return votes.open !== null ? VOTE_RUNNING_TEXT : null;
}

const outcomeText = (last: LastVoteView): string => {
  if (last.motion.kind === "addBot") return last.passed ? "Vote passed. A bot joins the table." : "The vote to add a bot did not pass.";
  if (!last.passed) return last.bot !== null ? `The vote to remove ${last.bot} did not pass.` : "The vote to raise the blinds did not pass.";
  return last.bot !== null ? `Vote passed. ${last.bot} leaves the table between hands.` : "Vote passed. The blinds go up with the next hand.";
};

/** The result of a vote that ended while the page was open, for a few seconds. One from before the page opened stays silent. */
function useFreshResult(last: LastVoteView | null): LastVoteView | null {
  const seen = useRef(last?.id ?? null);
  const [shown, setShown] = useState<LastVoteView | null>(null);
  const id = last?.id ?? null;
  useEffect(() => {
    if (id === seen.current) return;
    seen.current = id;
    setShown(last);
    const timer = setTimeout(() => setShown(null), RESULT_MS);
    return () => clearTimeout(timer);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return shown;
}

function OpenVote({ vote, votes, me, onCast }: { vote: VoteView; votes: VotesView; me: string | null; onCast: (id: string, yes: boolean) => void }) {
  const now = useLocalNow(0, true);
  const seconds = Math.max(0, Math.ceil((vote.endsAtMs - now) / 1000));
  const mine = me === null || !vote.voters.includes(me) ? null : vote.yes.includes(me) ? "yes" : vote.no.includes(me) ? "no" : "open";
  const next = votes.nextBlinds;
  const adding = vote.motion.kind === "addBot";
  const what = adding ? "add a bot" : vote.bot !== null ? `remove ${vote.bot}` : next !== null ? `raise the blinds to ${exactText(next.smallBlind)} / ${exactText(next.bigBlind)}` : "raise the blinds";
  // A vote to add a bot names its starter to everyone, the starter too.
  const mineToSay = vote.startedBy === me && !adding;
  return (
    <>
      <p className={styles.barText}>
        <strong>{mineToSay ? "You" : vote.startedBy}</strong> {mineToSay ? "want" : "wants"} to {what}.
        <span className="c-3" data-testid="vote-count">
          {" "}
          {vote.yes.length} of {vote.needed} yes{mine === "yes" || mine === "no" ? `, you voted ${mine}` : ""}
        </span>
      </p>
      <time className={styles.clock} aria-hidden="true">
        {seconds} s
      </time>
      {mine === "open" ? (
        <span className={styles.barButtons}>
          <button type="button" className="tp-btn small primary" onClick={() => onCast(vote.id, true)} data-testid="vote-yes">
            Yes
          </button>
          <button type="button" className="tp-btn small" onClick={() => onCast(vote.id, false)} data-testid="vote-no">
            No
          </button>
        </span>
      ) : null}
    </>
  );
}

/** The vote that is running, or how the last one ended: a row of its own above the table, so it never covers a card or a control. */
export function VoteBar({ votes, me, onCast }: { votes: VotesView; me: string | null; onCast: (id: string, yes: boolean) => void }) {
  const result = useFreshResult(votes.last);
  if (votes.open === null && result === null) return null;
  return (
    <div className={styles.bar} role="status" data-testid="vote-bar">
      {votes.open !== null ? <OpenVote key={votes.open.id} vote={votes.open} votes={votes} me={me} onCast={onCast} /> : result !== null ? <p className={styles.barText}>{outcomeText(result)}</p> : null}
    </div>
  );
}

const BLINDS_TEXT: Record<VotesView["blinds"], string> = {
  open: "",
  agreed: "Agreed. The new blinds start with the next hand.",
  max: "The blinds are as high as they can go at this table.",
  fixed: "The blinds of this table cannot change.",
};

export interface VotesPanelProps {
  state: PublicTableState;
  votes: VotesView;
  seated: boolean;
  onStart: (motion: Motion) => void;
}

/** The Votes tab of the drawer: raise the blinds, send a bot away or ask for one. */
export function VotesPanel({ state, votes, seated, onStart }: VotesPanelProps) {
  const refusal = startRefusal(votes, seated);
  const bots = state.seats.filter((s) => s.bot);
  const { rules } = state;
  // Absent from an older table service, which takes no vote to add a bot.
  const table = state.bots;
  const full = table !== undefined && table.wanted >= table.max;
  return (
    <>
      <section className={`tp-panel ${styles.section}`} aria-label="Raise the blinds" data-testid="vote-blinds">
        <h2 className="t-h3">Raise the blinds</h2>
        <dl className={styles.blinds}>
          <dt>Now</dt>
          <dd data-testid="blinds-now">{exactText(rules.smallBlind)} / {exactText(rules.bigBlind)}</dd>
          {votes.nextBlinds !== null ? (
            <>
              <dt>After the vote</dt>
              <dd data-testid="blinds-next">{exactText(votes.nextBlinds.smallBlind)} / {exactText(votes.nextBlinds.bigBlind)}</dd>
            </>
          ) : null}
        </dl>
        {votes.blinds === "open" ? (
          <button type="button" className="tp-btn primary" disabled={refusal !== null} onClick={() => onStart({ kind: "raiseBlinds" })} data-testid="start-blinds-vote">
            Start a vote to double the blinds
          </button>
        ) : (
          <p className="t-small c-2">{BLINDS_TEXT[votes.blinds]}</p>
        )}
      </section>
      <section className={`tp-panel ${styles.section}`} aria-label="Remove a bot" data-testid="vote-bots">
        <h2 className="t-h3">Remove a bot</h2>
        {bots.length === 0 ? <p className="t-small c-2">No bot is seated.</p> : null}
        {bots.map((bot) => (
          <div key={bot.seat} className={styles.botRow}>
            <span className={styles.botName}>{bot.username}</span>
            <BotTag />
            <button type="button" className="tp-btn small" disabled={refusal !== null || bot.votedOut === true || bot.leaving || votes.botsOut.includes(bot.username)} onClick={() => onStart({ kind: "removeBot", seat: bot.seat })} data-testid={`start-bot-vote-${bot.seat}`}>
              {bot.votedOut === true || bot.leaving || votes.botsOut.includes(bot.username) ? "Leaving" : "Vote to remove"}
            </button>
          </div>
        ))}
        {bots.length > 0 ? <p className="t-small c-3">You can also right-click a bot at the table.</p> : null}
      </section>
      {table !== undefined ? (
        <section className={`tp-panel ${styles.section}`} aria-label="Add a bot" data-testid="vote-add-bot">
          <h2 className="t-h3">Add a bot</h2>
          {table.max === 0 ? (
            <p className="t-small c-2">This table is for players only.</p>
          ) : (
            <>
              <button type="button" className="tp-btn primary" disabled={refusal !== null || full} onClick={() => onStart({ kind: "addBot" })} data-testid="start-add-bot-vote">
                Vote to add a bot
              </button>
              {full ? <p className="t-small c-2">{ALL_BOTS_TEXT}</p> : null}
            </>
          )}
        </section>
      ) : null}
      <p className="t-small c-3" data-testid="vote-rules">
        {refusal !== null ? `${refusal} ` : ""}Only people seated here vote; bots never do. A vote passes when more than half say yes within 30 seconds. When the last person leaves, the blinds go back and the bots may return.
      </p>
    </>
  );
}

export interface BotMenuAt {
  seat: number;
  username: string;
  x: number;
  y: number;
}

export interface SeatMenuAt {
  seat: number;
  x: number;
  y: number;
}

/** A menu of one item at a right-click: it takes the focus and closes on Escape, a press elsewhere or a resize. */
function RightClickMenu({ at, label, testId, itemTestId, item, refusal, onPick, onClose }: { at: SeatMenuAt; label: string; testId: string; itemTestId: string; item: string; refusal: string | null; onPick: () => void; onClose: () => void }) {
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    itemRef.current?.focus();
    const outside = (e: Event): void => {
      if (!(e.target instanceof Node) || !menuRef.current?.contains(e.target)) onClose();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);
  const left = Math.max(8, Math.min(at.x, window.innerWidth - MENU_WIDTH - 8));
  const top = Math.max(8, Math.min(at.y, window.innerHeight - MENU_HEIGHT - 8));
  return (
    <div ref={menuRef} className={styles.menu} style={{ left, top, width: MENU_WIDTH }} role="menu" aria-label={label} data-testid={testId}>
      <button
        ref={itemRef}
        type="button"
        role="menuitem"
        aria-disabled={refusal !== null}
        onClick={() => {
          if (refusal !== null) return;
          onPick();
          onClose();
        }}
        data-testid={itemTestId}
      >
        {item}
      </button>
      {refusal !== null ? <p className="t-small c-3">{refusal}</p> : null}
    </div>
  );
}

/** The menu a right-click on a bot opens. */
export function BotMenu({ at, votes, seated, leaving, onStart, onClose }: { at: BotMenuAt; votes: VotesView; seated: boolean; leaving: boolean; onStart: (motion: Motion) => void; onClose: () => void }) {
  const refusal = leaving || votes.botsOut.includes(at.username) ? "This bot is already leaving." : startRefusal(votes, seated);
  return <RightClickMenu at={at} label={`${at.username}, a bot`} testId="bot-menu" itemTestId="bot-menu-remove" item={`Vote to remove ${at.username}`} refusal={refusal} onPick={() => onStart({ kind: "removeBot", seat: at.seat })} onClose={onClose} />;
}

/** The menu a right-click on an empty seat opens, at a table with bots. `full`: every bot of the table is already wanted. */
export function SeatMenu({ at, votes, seated, full, onStart, onClose }: { at: SeatMenuAt; votes: VotesView; seated: boolean; full: boolean; onStart: (motion: Motion) => void; onClose: () => void }) {
  const refusal = startRefusal(votes, seated) ?? (full ? ALL_BOTS_TEXT : null);
  return <RightClickMenu at={at} label={`Seat ${at.seat + 1}, empty`} testId="seat-menu" itemTestId="seat-menu-add-bot" item="Vote to add a bot here" refusal={refusal} onPick={() => onStart({ kind: "addBot", seat: at.seat })} onClose={onClose} />;
}
