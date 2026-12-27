"use client";

import type { HostAction, HostActView, LastVoteView, Motion, PublicTableState, VotesView, VoteView } from "@telcoinpoker/shared";
import { useEffect, useRef, useState } from "react";
import { exactText } from "../../lib/table/amounts";
import { useLocalNow } from "../../lib/table/useLocalNow";
import { BotTag } from "../BotTag";
import styles from "./Votes.module.css";

const RESULT_MS = 5_000;
/** How long the table service is waited for after a press, before the page says that no answer came. */
const ANSWER_MS = 8_000;
/** The server's VOTE_MS in seconds: the length of the bar. */
const VOTE_SECONDS = 30;
const MENU_WIDTH = 248;
const MENU_HEIGHT = 64;
const NOT_SEATED_TEXT = "Take a seat to vote.";
const VOTE_RUNNING_TEXT = "Another vote is running.";
const ALL_BOTS_TEXT = "Every bot of this table is already joining.";
const NO_ANSWER_TEXT = "The table did not answer. Try again.";
const NOT_CONNECTED_TEXT = "Reconnecting to the table...";
const HIGHEST_TEXT = "The blinds are at their highest.";

/** The table's votes with a vote to add a bot, which the server sends in fields of its own, in the place of any other. */
export function allVotes(votes: VotesView): VotesView {
  return { ...votes, open: votes.addOpen ?? votes.open, last: votes.addLast ?? votes.last };
}

/** Why this player cannot start a vote now, or null. */
export function startRefusal(votes: VotesView, seated: boolean): string | null {
  if (!seated) return NOT_SEATED_TEXT;
  return votes.open !== null ? VOTE_RUNNING_TEXT : null;
}

/** Said to a seated player whom the running vote began without. */
export const LATE_TEXT = "This vote began before you joined.";

const toBlinds = (next: VotesView["nextBlinds"]): string => (next === null ? "" : ` to ${exactText(next.smallBlind)} / ${exactText(next.bigBlind)}`);

export function motionText(vote: VoteView): string {
  if (vote.motion.kind === "addBot") return "add a bot";
  return vote.bot !== null ? `remove ${vote.bot}` : `double the blinds${toBlinds(vote.blinds ?? null)}`;
}

export function mineOf(vote: VoteView, me: string | null): "yes" | "no" | "open" | null {
  if (me === null || !vote.voters.includes(me)) return null;
  return vote.yes.includes(me) ? "yes" : vote.no.includes(me) ? "no" : "open";
}

function outcomeText(last: LastVoteView, agreed: VotesView["nextBlinds"]): string {
  if (!last.passed) {
    if (last.yes === undefined || last.needed === undefined) return "Not passed";
    // A vote to add a bot can have its yes votes and still find no free seat.
    return last.yes >= last.needed ? "Not passed: the table has no room for it" : `Not passed: ${last.yes} of ${last.needed} said yes`;
  }
  if (last.motion.kind === "addBot") return "Passed: a bot joins the table";
  return last.bot !== null ? `Passed: ${last.bot} leaves between hands` : `Passed: the blinds double${toBlinds(agreed)} with the next hand`;
}

function hostText({ act, bot, endedVote }: HostActView): string {
  if (endedVote) {
    const did = act === "removeBot" ? `removed ${bot ?? "a bot"}` : act === "addBot" ? "added a bot" : "changed the blinds";
    return `The host ${did}, so the vote ended.`;
  }
  if (act === "removeBot") return `The host removed ${bot ?? "a bot"}. It leaves between hands.`;
  if (act === "addBot") return "The host added a bot. It joins between hands.";
  const what = act === "raiseBlinds" ? "doubled the blinds" : act === "lowerBlinds" ? "halved the blinds" : "put the blinds back to the start level";
  return `The host ${what}. It starts with the next hand.`;
}

/**
 * How the last vote ended, or what the host just did, for a few seconds. What had happened before the page first saw the table's
 * votes stays silent.
 */
export function useVoteNote(votes: VotesView | null): string | null {
  const last = votes?.last ?? null;
  const host = votes?.hostAct ?? null;
  const seen = useRef<{ last: string | null; host: string | null } | null>(null);
  const [note, setNote] = useState<{ text: string; key: string } | null>(null);
  const known = votes !== null;
  const lastId = last?.id ?? null;
  const hostId = host?.id ?? null;
  useEffect(() => {
    if (!known) return;
    const before = seen.current;
    seen.current = { last: lastId, host: hostId };
    if (before === null) return;
    if (host !== null && hostId !== before.host) setNote({ text: hostText(host), key: hostId as string });
    // The amounts are named only while the raise is agreed: once it is in force, the next ones are a further doubling.
    else if (last !== null && lastId !== before.last) setNote({ text: outcomeText(last, votes?.blinds === "agreed" ? votes.nextBlinds : null), key: lastId as string });
  }, [known, lastId, hostId]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = note?.key;
  useEffect(() => {
    if (key === undefined) return;
    const timer = setTimeout(() => setNote(null), RESULT_MS);
    return () => clearTimeout(timer);
  }, [key]);
  return note?.text ?? null;
}

export function secondsLeft(vote: VoteView, now: number): number {
  return Math.max(0, Math.ceil((vote.endsAtMs - now) / 1000));
}

/** The running vote at the top of the Votes tab: what it is, my voice, the count and the time left. */
function VoteCard({ vote, me, onCast }: { vote: VoteView; me: string | null; onCast: (id: string, yes: boolean) => void }) {
  const seconds = secondsLeft(vote, useLocalNow(0, true));
  const mine = mineOf(vote, me);
  return (
    <section className={`tp-panel ${styles.section} ${styles.card}`} aria-label="The running vote" data-testid="vote-card">
      <p className={styles.cardText}>
        <strong>{vote.startedBy}</strong> wants to {motionText(vote)}.
      </p>
      {me !== null && vote.late?.includes(me) ? <p className={styles.cardText}>{LATE_TEXT}</p> : null}
      {mine === "yes" || mine === "no" ? <p className={styles.cardText}>You voted {mine}</p> : null}
      <p className={styles.cardText}>
        {vote.yes.length} of {vote.needed} needed
      </p>
      <div className={styles.timeRow} aria-hidden="true">
        <progress className={styles.progress} max={VOTE_SECONDS} value={seconds} />
        <time className={styles.clock}>{seconds} s</time>
      </div>
      {mine === "open" ? (
        <span className={styles.barButtons}>
          <button type="button" className="tp-btn primary" onClick={() => onCast(vote.id, true)} data-testid="card-vote-yes">
            Yes
          </button>
          <button type="button" className="tp-btn" onClick={() => onCast(vote.id, false)} data-testid="card-vote-no">
            No
          </button>
        </span>
      ) : null}
    </section>
  );
}

export interface VotesPanelProps {
  state: PublicTableState;
  votes: VotesView;
  seated: boolean;
  me: string | null;
  /** An admin pass holder: acts at once, without a vote. */
  host: boolean;
  connected: boolean;
  /** The table service's latest message and its number, which says why a press was refused. */
  notice: string | null;
  noticeSeq: number;
  /** How the last vote ended, or what the host just did; null after a few seconds. */
  note: string | null;
  onStart: (motion: Motion) => void;
  onHost: (act: HostAction) => void;
  onCast: (id: string, yes: boolean) => void;
  /** Leads to the table's seats. */
  onTakeSeat: () => void;
}

interface Press {
  key: string;
  seq: number;
  /** The vote or host action that was the newest when the button was pressed: a newer one is the answer. */
  before: string | null;
  host: boolean;
}

const keyOf = (action: Motion | HostAction): string => `${action.kind}:${"seat" in action ? (action.seat ?? "") : ""}`;

/** The Votes tab of the drawer: raise the blinds, send a bot away or ask for one. */
export function VotesPanel({ state, votes, seated, me, host, connected, notice, noticeSeq, note, onStart, onHost, onCast, onTakeSeat }: VotesPanelProps) {
  const [press, setPress] = useState<Press | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** The host's change of the blinds that waits for its second tap. */
  const [sure, setSure] = useState<HostAction["kind"] | null>(null);
  /** The host's change of the blinds until the new ones are shown: the big blind at the press, and the id of the answer. */
  const [held, setHeld] = useState<{ big: string; answer?: string | null } | null>(null);
  const newest = press?.host === true ? (votes.hostAct?.id ?? null) : (votes.last?.id ?? null);
  useEffect(() => {
    if (press === null) return;
    if (newest !== press.before || (!press.host && votes.open !== null)) {
      setPress(null);
      // A confirm step starts anew after every answer.
      setSure(null);
      if (press.host) setHeld((h) => (h === null ? null : { ...h, answer: newest }));
    } else if (noticeSeq !== press.seq) {
      setPress(null);
      setHeld(null);
      setFailed(notice ?? NO_ANSWER_TEXT);
    }
  }, [press, newest, votes.open, notice, noticeSeq]);
  useEffect(() => {
    if (press === null) return;
    const timer = setTimeout(() => {
      setPress(null);
      setHeld(null);
      setFailed(NO_ANSWER_TEXT);
    }, ANSWER_MS);
    return () => clearTimeout(timer);
  }, [press]);

  const myWait = votes.waits?.find((w) => w.username === me)?.untilMs ?? 0;
  const now = useLocalNow(0, myWait > 0);
  const wait = myWait > 0 && now > 0 ? Math.max(0, Math.ceil((myWait - now) / 1000)) : 0;
  const reason = !connected
    ? NOT_CONNECTED_TEXT
    : host
      ? null
      : (startRefusal(votes, seated) ?? (wait > 0 ? `Wait ${wait} s before the next vote.` : null));

  const bots = state.seats.filter((s) => s.bot);
  const { rules } = state;
  // Absent from an older table service, which takes no vote to add a bot.
  const table = state.bots;
  const full = table !== undefined && table.wanted >= table.max;
  const othersSeated = state.seats.some((s) => !s.bot && s.username !== me);
  const leaving = (bot: PublicTableState["seats"][number]): boolean => bot.votedOut === true || bot.leaving || votes.botsOut.includes(bot.username);
  // A vote is started once; a host's presses do not wait for each other.
  const disabled = reason !== null || (press !== null && !press.host);
  // The host's presses of different buttons do not wait for each other; the same button, and the blinds as one, wait for the answer.
  const sent = (action: HostAction): boolean => press?.key === keyOf(action);
  const blindsSent = press?.host === true && /Blinds:/.test(press.key);
  // Until the new blinds are shown, or a later action of a host replaces the one that was answered.
  const blindsHeld = held !== null && held.big === rules.bigBlind && (held.answer === undefined || held.answer === (votes.hostAct?.id ?? null));
  // A first tap was about the blinds as they stood then.
  useEffect(() => setSure(null), [votes.level, host]);

  const start = (motion: Motion): void => {
    setFailed(null);
    setPress({ key: keyOf(motion), seq: noticeSeq, before: votes.last?.id ?? null, host: false });
    onStart(motion);
  };
  const act = (action: HostAction): void => {
    setFailed(null);
    setSure(null);
    if (/Blinds$/.test(action.kind)) setHeld({ big: rules.bigBlind });
    setPress({ key: keyOf(action), seq: noticeSeq, before: votes.hostAct?.id ?? null, host: true });
    onHost(action);
  };
  const label = (motion: Motion, idle: string): string => (press?.key === keyOf(motion) ? "Starting…" : idle);
  const blindsButton = (kind: "raiseBlinds" | "lowerBlinds" | "resetBlinds", testId: string, idle: string, again: string) => (
    <button
      type="button"
      className="tp-btn primary"
      disabled={disabled || blindsSent || blindsHeld}
      onClick={() => (othersSeated && sure !== kind ? setSure(kind) : act({ kind, level: votes.level ?? 0 }))}
      data-testid={testId}
    >
      {sure === kind ? again : idle}
    </button>
  );

  return (
    <>
      {reason !== null ? (
        <div className={styles.reason} data-testid="vote-reason">
          <p>{reason}</p>
          {connected && !seated ? (
            <button type="button" className="tp-btn primary" onClick={onTakeSeat} data-testid="vote-take-seat">
              Take a seat
            </button>
          ) : null}
        </div>
      ) : null}
      {host ? <p className="t-small c-2">You are the host. What you press here happens at once, without a vote.</p> : null}
      {failed !== null ? (
        <p className={styles.failed} role="alert" data-testid="vote-failed">
          {failed}
        </p>
      ) : null}
      {votes.open !== null ? <VoteCard key={votes.open.id} vote={votes.open} me={me} onCast={onCast} /> : null}
      {votes.open === null && note !== null ? (
        <p className={styles.reason} data-testid="vote-result">
          {note}
        </p>
      ) : null}
      <section className={`tp-panel ${styles.section}`} aria-label="Raise the blinds" data-testid="vote-blinds">
        <h2 className="t-h3">{host ? "Blinds" : "Raise the blinds"}</h2>
        <dl className={styles.blinds}>
          <dt>Now</dt>
          <dd data-testid="blinds-now">{exactText(rules.smallBlind)} / {exactText(rules.bigBlind)}</dd>
          {!host && votes.nextBlinds !== null ? (
            <>
              <dt>After the vote</dt>
              <dd data-testid="blinds-next">{exactText(votes.nextBlinds.smallBlind)} / {exactText(votes.nextBlinds.bigBlind)}</dd>
            </>
          ) : null}
        </dl>
        {votes.blinds === "fixed" ? <p className="t-small c-2">The blinds of this table cannot change.</p> : null}
        {!host && votes.blinds === "agreed" ? <p className="t-small c-2">Agreed. The new blinds start with the next hand.</p> : null}
        {votes.blinds !== "fixed" && (host ? votes.canDouble === false : votes.blinds === "max") ? <p className="t-small c-2">{HIGHEST_TEXT}</p> : null}
        {host && votes.blinds !== "fixed" ? (
          <>
            {votes.canDouble === true ? blindsButton("raiseBlinds", "host-double", "Double the blinds", "Tap again to double the blinds") : null}
            {(votes.level ?? 0) > 0 ? blindsButton("lowerBlinds", "host-halve", "Halve the blinds", "Tap again to halve the blinds") : null}
            {(votes.level ?? 0) > 1 ? blindsButton("resetBlinds", "host-reset", "Back to the start level", "Tap again to go back to the start level") : null}
          </>
        ) : null}
        {!host && seated && votes.blinds === "open" ? (
          <button type="button" className="tp-btn primary" disabled={disabled} onClick={() => start({ kind: "raiseBlinds" })} data-testid="start-blinds-vote">
            {label({ kind: "raiseBlinds" }, `Start a vote to double the blinds${toBlinds(votes.nextBlinds)}`)}
          </button>
        ) : null}
      </section>
      <section className={`tp-panel ${styles.section}`} aria-label="Remove a bot" data-testid="vote-bots">
        <h2 className="t-h3">Remove a bot</h2>
        {bots.length === 0 ? <p className="t-small c-2">No bot is seated.</p> : null}
        {bots.map((bot) => (
          <div key={bot.seat} className={styles.botRow}>
            <span className={styles.botName}>{bot.username}</span>
            <BotTag />
            {host ? (
              <button type="button" className="tp-btn small" disabled={disabled || leaving(bot) || sent({ kind: "removeBot", seat: bot.seat })} onClick={() => act({ kind: "removeBot", seat: bot.seat })} data-testid={`host-remove-${bot.seat}`}>
                {leaving(bot) ? "Leaving" : "Remove"}
              </button>
            ) : seated ? (
              <button type="button" className="tp-btn small" disabled={disabled || leaving(bot)} onClick={() => start({ kind: "removeBot", seat: bot.seat })} data-testid={`start-bot-vote-${bot.seat}`}>
                {leaving(bot) ? "Leaving" : label({ kind: "removeBot", seat: bot.seat }, "Vote to remove")}
              </button>
            ) : null}
          </div>
        ))}
        {/* A touch screen has no right-click, and a long press does not open the menu on every phone. */}
        {bots.length > 0 && (host || seated) ? <p className={`t-small c-3 ${styles.rightClick}`}>You can also right-click a bot at the table.</p> : null}
      </section>
      {table !== undefined ? (
        <section className={`tp-panel ${styles.section}`} aria-label="Add a bot" data-testid="vote-add-bot">
          <h2 className="t-h3">Add a bot</h2>
          {table.max === 0 ? (
            <p className="t-small c-2">This table is for players only.</p>
          ) : (
            <>
              {host ? (
                <button type="button" className="tp-btn primary" disabled={disabled || full || sent({ kind: "addBot" })} onClick={() => act({ kind: "addBot" })} data-testid="host-add-bot">
                  Add a bot
                </button>
              ) : seated ? (
                <button type="button" className="tp-btn primary" disabled={disabled || full} onClick={() => start({ kind: "addBot" })} data-testid="start-add-bot-vote">
                  {label({ kind: "addBot" }, "Vote to add a bot")}
                </button>
              ) : null}
              {full ? <p className="t-small c-2">{ALL_BOTS_TEXT}</p> : null}
            </>
          )}
        </section>
      ) : null}
      <p className="t-small c-3" data-testid="vote-rules">
        Only people seated here vote; bots never do. A vote passes when more than half say yes within 30 seconds. When the last person leaves, the blinds go back and the bots may return.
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
export function BotMenu({ at, votes, seated, host, leaving, onStart, onClose }: { at: BotMenuAt; votes: VotesView; seated: boolean; host: boolean; leaving: boolean; onStart: (motion: Motion) => void; onClose: () => void }) {
  const refusal = leaving || votes.botsOut.includes(at.username) ? "This bot is already leaving." : host ? null : startRefusal(votes, seated);
  return <RightClickMenu at={at} label={`${at.username}, a bot`} testId="bot-menu" itemTestId="bot-menu-remove" item={host ? `Remove ${at.username}` : `Vote to remove ${at.username}`} refusal={refusal} onPick={() => onStart({ kind: "removeBot", seat: at.seat })} onClose={onClose} />;
}

/** The menu a right-click on an empty seat opens, at a table with bots. `full`: every bot of the table is already wanted. */
export function SeatMenu({ at, votes, seated, host, full, onStart, onClose }: { at: SeatMenuAt; votes: VotesView; seated: boolean; host: boolean; full: boolean; onStart: (motion: Motion) => void; onClose: () => void }) {
  const refusal = (host ? null : startRefusal(votes, seated)) ?? (full ? ALL_BOTS_TEXT : null);
  return <RightClickMenu at={at} label={`Seat ${at.seat + 1}, empty`} testId="seat-menu" itemTestId="seat-menu-add-bot" item={host ? "Add a bot here" : "Vote to add a bot here"} refusal={refusal} onPick={() => onStart({ kind: "addBot", seat: at.seat })} onClose={onClose} />;
}
