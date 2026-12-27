"use client";

import { parseWeiString, type LegalView } from "@telcoinpoker/shared";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { balanceText, exactText, toDecimal, unitText } from "../../lib/table/amounts";
import { isTyping } from "../../lib/table/typing";
import { checkRaise, visibleActions } from "../../lib/table/actionBar";
import { isAllIn, isOpenBet, raisePotPercent } from "../../lib/table/betMath";
import { amountToSlider, presetAmount, presetLabel, presetsFor, sliderScale, sliderToAmount, type PresetKind } from "../../lib/table/sizing";
import { parseAmount } from "../../lib/parseTel";
import { showsChips, unitName } from "../../lib/unit";

export interface ActionBarProps {
  legal: LegalView;
  /** May return false (or a promise of false) when nothing was sent: the bar then returns to normal. */
  onAct: (action: 0 | 1 | 2 | 3, amount: bigint) => boolean | void | Promise<boolean | void>;
  /** Table facts the sizing row needs. Optional so the bar works with the legal set alone. */
  pot?: bigint;
  betToMatch?: bigint;
  myStreetBet?: bigint;
  street?: number;
  smallBlind?: bigint;
  bigBlind?: bigint;
  /** The latest refusal (server error or local notice): it ends a pending click and re-enables the bar. */
  refusal?: string | null;
  /** Goes up with every server notice, so the same refusal twice in a row ends a pending click both times. */
  refusalSeq?: number;
  /** Set while a queued pre-action has been (or is being) sent for this turn: the bar is pending and disabled from the first frame. */
  lockedText?: string | null;
  /** Why the table cannot hear a press right now: while set, nothing can be sent and the status line says this. */
  blocked?: string | null;
  /** Shown in the status line while it has nothing else to say. */
  tip?: ReactNode;
  /** The practice table: a press applies at once, so the status line never speaks of a wait. It changes no press. */
  practice?: boolean;
  /** An upright phone: fewer quick raises. */
  upright?: boolean;
}

export const PENDING_TIMEOUT_MS = 20000;
/** An all-in needs a second press within this time. */
export const ALL_IN_CONFIRM_MS = 3000;

const RAISE_FIELD_ID = "raise-amount";
const SENT = " sent, waiting for the chain";

/** Rendered only on the player's own turn. Fold, Check or Call and Raise keep fixed places (UI-DESIGN 5.4). */
export function ActionBar({ legal, onAct, pot = 0n, betToMatch = 0n, myStreetBet = 0n, street = 0, smallBlind = 1n, bigBlind = 1n, refusal = null, refusalSeq = 0, lockedText = null, blocked = null, tip = null, practice = false, upright = false }: ActionBarProps) {
  const shown = visibleActions(legal);
  const min = legal.raiseMin === null ? 0n : BigInt(legal.raiseMin);
  const max = legal.raiseMax === null ? 0n : BigInt(legal.raiseMax);
  const [raiseText, setRaiseText] = useState(legal.raiseMin === null ? "" : toDecimal(min));
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<PresetKind | null>(null);
  // The bar is keyed by hand and turn seq, so a new turn state remounts it and clears this.
  const [pending, setPending] = useState<{ text: string; refusalAtClick: string | null; seqAtClick: number } | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  // The press that waits for a second one: a fold when a check is free, or an all-in.
  const [confirm, setConfirm] = useState<"fold" | "allin" | null>(null);
  const busy = (pending !== null && !timedOut) || lockedText !== null;
  const unavailable = busy || blocked !== null;
  // A press that was waiting while the connection was down may be lost, also a queued one (`lockedText`).
  const [dropped, setDropped] = useState(false);
  const sentBefore = useRef(false);

  useEffect(() => {
    if (blocked !== null) {
      sentBefore.current = pending !== null || lockedText !== null;
    } else if (sentBefore.current) {
      sentBefore.current = false;
      setPending(null);
      setDropped(true);
    }
  }, [blocked, pending, lockedText]);

  function send(action: 0 | 1 | 2 | 3, amount: bigint, text: string): void {
    if (unavailable) return;
    setPending({ text, refusalAtClick: refusal, seqAtClick: refusalSeq });
    setDropped(false);
    setTimedOut(false);
    setError(null);
    setConfirm(null);
    void Promise.resolve(onAct(action, amount)).then((ok) => {
      if (ok === false) setPending(null);
    }).catch(() => setPending(null));
  }

  useEffect(() => {
    if (pending !== null && refusal !== null && (refusal !== pending.refusalAtClick || refusalSeq !== pending.seqAtClick)) setPending(null);
  }, [refusal, refusalSeq, pending]);

  useEffect(() => {
    if (pending === null) return;
    const timer = setTimeout(() => setTimedOut(true), PENDING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [pending]);

  useEffect(() => {
    if (confirm !== "allin") return;
    const timer = setTimeout(() => setConfirm(null), ALL_IN_CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [confirm]);

  const parsed = parseAmount(raiseText);
  const amount = parsed.ok ? parsed.wei : null;
  const scale = sliderScale(min, max, smallBlind);
  const ctx = { myStreetBet, betToMatch, pot, min, max };
  const share = amount === null ? null : raisePotPercent(amount, ctx);
  const raiseWord = isOpenBet(betToMatch) ? "Raise to" : "Bet";
  const presets = presetsFor(street, upright);

  function fold(): void {
    if (busy) return;
    if (shown.includes("check") && confirm !== "fold") {
      setError(null);
      return setConfirm("fold");
    }
    send(0, 0n, `Fold${SENT}`);
  }

  function checkOrCall(): void {
    if (shown.includes("check")) send(1, 0n, `Check${SENT}`);
    else if (legal.call !== null) send(2, 0n, `Call ${unitText(parseWeiString(legal.call))}${SENT}`);
  }

  function raise(): void {
    if (busy) return;
    const check = checkRaise(raiseText, legal, showsChips() ? exactText : balanceText, !isOpenBet(betToMatch));
    if (!check.ok) return setError(check.message);
    setError(null);
    if (isAllIn(check.amount, max) && confirm !== "allin") return setConfirm("allin");
    send(3, check.amount, `${raiseWord} ${unitText(check.amount)}${SENT}`);
  }

  const setAmount = (wei: bigint, kind: PresetKind | null = null): void => {
    setRaiseText(toDecimal(wei < min ? min : wei > max ? max : wei));
    setActive(kind);
    setError(null);
    setConfirm(null);
  };
  const nudge = (by: bigint): void => setAmount((amount ?? min) + by);

  /** What a key does, or null when it is not a hotkey here. In the raise field only Enter and the nudges work; the rest is typing. */
  function hotkey(key: string, inRaiseField: boolean): (() => void) | null {
    if (shown.includes("raise")) {
      if (key === "+") return () => nudge(bigBlind);
      if (key === "-") return () => nudge(-bigBlind);
      if (key === "enter" && inRaiseField) return raise;
    }
    if (inRaiseField) return null;
    if (key === "f" && shown.includes("fold")) return fold;
    if (key === "c") return checkOrCall;
    if (!shown.includes("raise")) return null;
    if (key === "r") return () => document.getElementById(RAISE_FIELD_ID)?.focus();
    const preset = /^[1-6]$/.test(key) ? presets[Number(key) - 1] : undefined;
    return preset ? () => setAmount(presetAmount(preset, ctx), preset) : null;
  }

  function onKey(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.repeat) {
      // A held Enter would press a focused button again and again, and so answer its own confirmation.
      if (event.key === "Enter" && event.target instanceof HTMLElement && event.target.closest(".tp-actions")) event.preventDefault();
      return;
    }
    if (blocked !== null) return;
    const inRaiseField = event.target instanceof HTMLElement && event.target.id === RAISE_FIELD_ID;
    if (isTyping(event.target) && !inRaiseField) return;
    const run = hotkey(event.key.toLowerCase(), inRaiseField);
    if (run === null) return;
    event.preventDefault();
    run();
  }

  // One listener for the life of the bar; it always calls the handler of the latest render.
  const latestOnKey = useRef(onKey);
  useEffect(() => {
    latestOnKey.current = onKey;
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => latestOnKey.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  /** A control names its key only while the key works: not at all while blocked, and not on a disabled button. */
  const keyed = (works: boolean, keys: string, title = `Key ${keys}`) => (works ? { "aria-keyshortcuts": keys, title } : {});

  const sliderAt = amountToSlider(amount ?? min, min, scale);
  const pendingText = practice ? null : pending === null ? lockedText : timedOut ? `${pending.text.replace(SENT, "")} sent; the chain has not confirmed it yet.` : pending.text;
  return (
    <div className={`tp-actionbar a-rise ${busy ? "is-pending" : ""}`} data-testid="action-bar" aria-busy={busy} data-pending={busy ? "true" : "false"}>
      {/* One line that is always there, so a click, an error or a question never changes the band's height. */}
      <div className="tp-actstatus">
        {error ? (
          <p className="error c-coral" role="alert" title={error} data-testid="act-error">
            {error}
          </p>
        ) : blocked !== null ? (
          <p className="c-2" role="status" title={blocked} data-testid="act-blocked">
            {blocked}
          </p>
        ) : pendingText !== null ? (
          <p className="pending-line" role="status" title={pendingText} data-testid="act-pending">
            <span className="tp-spinner" aria-hidden="true" />
            <span>{pendingText}</span>
          </p>
        ) : confirm !== null ? (
          <p className="c-2" role="status">
            {confirm === "fold" ? "Checking is free." : "Press again to put in your whole stack."}
          </p>
        ) : dropped ? (
          <p className="c-2" role="status" data-testid="act-note">
            The connection dropped. Press again if your action does not show.
          </p>
        ) : tip}
      </div>
      {shown.includes("raise") ? (
        <div className="tp-sizing">
          <div className="tp-presets">
            {presets.map((kind, i) => (
              <button key={kind} type="button" className={`tp-preset ${active === kind ? "on" : ""}`} aria-keyshortcuts={String(i + 1)} title={`Key ${i + 1}`} onClick={() => setAmount(presetAmount(kind, ctx), kind)} data-testid={`act-preset-${i}`}>
                {presetLabel(kind)}
              </button>
            ))}
          </div>
          <div className="tp-slider" style={{ "--at": scale.steps === 0 ? 1 : sliderAt / scale.steps } as CSSProperties}>
            <div className="trk">
              <div className="fill" />
            </div>
            <input
              type="range"
              min={0}
              max={scale.steps}
              step={1}
              value={sliderAt}
              disabled={scale.steps === 0}
              aria-label="Raise size"
              onChange={(e) => setAmount(sliderToAmount(Number(e.target.value), min, max, scale))}
            />
            <span className="thumb" aria-hidden="true" />
          </div>
          <button type="button" className="tp-iconbtn" aria-label="One big blind less" {...keyed(blocked === null, "-")} onClick={() => nudge(-bigBlind)}>
            -
          </button>
          <label className="sr-only" htmlFor={RAISE_FIELD_ID}>
            {raiseWord} ({unitName()})
          </label>
          <input
            id={RAISE_FIELD_ID}
            className="tp-input t-num tp-raise"
            inputMode="decimal"
            autoComplete="off"
            placeholder={legal.raiseMin !== null && legal.raiseMax !== null ? `${exactText(legal.raiseMin)} to ${exactText(legal.raiseMax)}` : ""}
            value={raiseText}
            onChange={(e) => {
              setRaiseText(e.target.value);
              setActive(null);
              setConfirm(null);
            }}
            data-testid="act-raise-amount"
            {...keyed(blocked === null, "R", busy ? "Key R" : "Key R, then Enter to send")}
          />
          <button type="button" className="tp-iconbtn" aria-label="One big blind more" {...keyed(blocked === null, "+")} onClick={() => nudge(bigBlind)}>
            +
          </button>
        </div>
      ) : null}
      <div className="tp-actions">
        {shown.includes("fold") ? (
          <button type="button" className={`tp-action fold ${confirm === "fold" ? "confirm" : ""}`} onClick={fold} disabled={unavailable} data-confirm={confirm === "fold" ? "true" : undefined} data-testid="act-fold" {...keyed(!unavailable, "F")}>
            {confirm === "fold" ? "Fold anyway" : "Fold"}
            <span className="tp-key" aria-hidden="true">F</span>
          </button>
        ) : (
          <span />
        )}
        {shown.includes("check") ? (
          <button type="button" className={`tp-action call ${confirm === "fold" ? "confirm" : ""}`} onClick={checkOrCall} disabled={unavailable} data-testid="act-check" {...keyed(!unavailable, "C")}>
            {confirm === "fold" ? "Check instead?" : "Check"}
            <span className="tp-key" aria-hidden="true">C</span>
          </button>
        ) : legal.call !== null ? (
          <button type="button" className="tp-action call" onClick={checkOrCall} disabled={unavailable} data-testid="act-call" {...keyed(!unavailable, "C")}>
            Call <small>{unitText(parseWeiString(legal.call))}</small>
            <span className="tp-key" aria-hidden="true">C</span>
          </button>
        ) : (
          <span />
        )}
        {shown.includes("raise") ? (
          <button type="button" className={`tp-action raise ${confirm === "allin" ? "confirm" : ""}`} onClick={raise} disabled={unavailable} data-confirm={confirm === "allin" ? "true" : undefined} data-testid="act-raise">
            {confirm === "allin" ? "Confirm all-in" : raiseWord}
            <small>
              {amount === null ? "" : unitText(amount)}
              {share === null ? "" : ` · ${share}% of pot`}
            </small>
            <span className="tp-key" aria-hidden="true">R</span>
          </button>
        ) : (
          <span />
        )}
      </div>
    </div>
  );
}
