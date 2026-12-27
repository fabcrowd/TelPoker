"use client";

import type { HandResultView, HostAction, Motion, MyAccount } from "@telcoinpoker/shared";
import { ADIRI_PRESET_ENV, holdsSeat, parseWeiString } from "@telcoinpoker/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { eventAnnouncements, announcement } from "../../lib/table/announce";
import { networkForChain, publicChain } from "../../lib/table/readClient";
import { missingFor } from "../../lib/table/funds";
import { claimOnItsWay, claimOpen, useFaucet } from "../../lib/onboarding/useFaucet";
import { emptyTracker, tagLabel, trackState, withoutFreshStreets, type ActionTag } from "../../lib/table/actionLog";
import { turnDeadlineMs } from "../../lib/table/fee";
import { keyChip } from "../../lib/table/topBarInfo";
import { ownPending } from "../../lib/table/ownPending";
import { resultLines, resultSeatOf } from "../../lib/table/resultLines";
import { handName, handTitle } from "../../lib/table/handName";
import { isStickyNotice, NOTICE_MS, useAuthResolved, useExpiringNotice, useLocalNotice, useRemovalResolved } from "../../lib/table/notices";
import { useCommitmentCheck } from "../../lib/table/useCommitmentCheck";
import { useHeldTable } from "../../lib/table/useHeldTable";
import { useTurnTitle } from "../../lib/table/useTurnTitle";
import { useWakeLock } from "../../lib/table/useWakeLock";
import { renewSessionKey } from "../../lib/table/renewKey";
import { amountText, exactLabel } from "../../lib/table/amounts";
import { needsRenewal } from "../../lib/table/sessionKey";
import { displayChainKnown, setDisplayChain, unitName } from "../../lib/unit";
import { useTableSettings } from "../../lib/table/settings";
import { FLAT_QUERY, PHONE_QUERY } from "../../lib/table/layout";
import { bustHeldForOthers, heldForOthers } from "../../lib/table/topUp";
import { newClaimId, takeableSeats } from "../../lib/table/seatClaim";
import type { Signer } from "../../lib/table/signing";
import { viewProbes } from "../../lib/table/txGuard";
import { useTableConfig } from "../../lib/table/useTableConfig";
import { useTableSocket } from "../../lib/table/useTableSocket";
import { useTxList } from "../../lib/table/useTxList";
import { useWalletSession } from "../../lib/table/useWalletSession";
import { useAutoSignIn } from "../../lib/useAutoSignIn";
import { isRemoteProvider, reconnectRemoteWallet, remoteWalletUsable, walletStalled, watchAppLink } from "../../lib/remoteWallet";
import { useAppLink, useWalletHandoff, walletForSignIn } from "../../lib/useWalletHandoff";
import { useVisibleHeight } from "../../lib/visibleHeight";
import { loadTables } from "../../lib/lobby/load";
import { replacedBy } from "../../lib/tableNumbers";
import { walletErrorText } from "../../lib/wallet";
import { WalletHandoff } from "../WalletHandoff";
import { anyOpenSend, useSilentWallet, WAITING_LABEL, WALLET_SILENT_TEXT, watchOpenSends } from "../../lib/walletWait";
import { verifyDeckOnChain } from "../../lib/table/verifyDeck";
import chatStyles from "../chat/Chat.module.css";
import { ChatPanel } from "../chat/ChatPanel";
import { ChatBadge, ChatIcon } from "../chat/ChatGlance";
import { connectedText } from "../chat/connectedText";
import { useChatRoom } from "../chat/useChatRoom";
import { useSpeech } from "../../lib/chat/useSpeech";
import { EventPanel, EventStrip, showsPanel } from "../events/TableEvent";
import { TournamentBuyIn } from "../events/TournamentBuyIn";
import { useTableEvent } from "../events/useTableEvent";
import { ActionArea, type ActionAreaProps } from "./ActionArea";
import { TestnetBanner, TrustFacts } from "./Banners";
import { BarStatus, FULL_BAR_PX, useWindowAtLeast } from "./BarStatus";
import { Cashier } from "./Cashier";
import { ConnectionCard, connectionPhase } from "./ConnectionCard";
import { Drawer, type DrawerTab } from "./Drawer";
import { LiveExits } from "./Exits";
import { HandRanks } from "./HandRanks";
import { InviteAction, InviteFriend } from "./InviteFriend";
import { InviteSeats } from "./InvitePanel";
import { ActionLog } from "./ActionLog";
import { WatchLog, WatchStep } from "./Watching";
import { MuteButton, useMuted } from "./MuteButton";
import { NoSuchTable } from "./NoSuchTable";
import { ReplacedSeat } from "./EarlierSeats";
import { NoWalletStep } from "./NoWallet";
import { SessionKeyPrompt } from "./SessionKeyPrompt";
import { ResultPanel } from "./ResultPanel";
import { choiceOpen, ShowCards, useAutoMuck, useAutoShow } from "./ShowCards";
import { SettingsPanel } from "./SettingsPanel";
import { KEY_WAIT_TEXT, SitPanel } from "./SitPanel";
import { Stage } from "./Stage";
import styles from "./Table.module.css";
import { TableLoading } from "./TableLoading";
import { Ticker } from "./Ticker";
import { chatLabel, MenuIcon, PhoneCorners, TopBar } from "./TopBar";
import { TopUpBar, TopUpPanel } from "./TopUp";
import { HandLinks, TxList } from "./TxList";
import { useSeatClaim } from "./useSeatClaim";
import { useLocalNow } from "../../lib/table/useLocalNow";
import { NOT_CONNECTED, tableActions } from "./useTableActions";
import { useTopUp } from "./useTopUp";
import { allVotes, BotMenu, mineOf, SeatMenu, useVoteNote, VotesPanel, type BotMenuAt, type SeatMenuAt } from "./Votes";
import { VoteNotice } from "./VoteNotice";

/** A hand the server was restarted in the middle of: it says why nothing moves and about how long that lasts. */
function RecoveringLine({ untilMs }: { untilMs: number }) {
  const left = Math.ceil((untilMs - useLocalNow(0, true)) / 1000);
  const when = left >= 90 ? `in about ${Math.round(left / 60)} minutes` : left >= 45 ? "in about 1 minute" : left >= 10 ? `in about ${left} seconds` : "in a moment";
  return (
    <span className={styles.pickBar} data-testid="recovering-line">
      The last hand was interrupted. Bets are being returned, and play goes on {when}.
    </span>
  );
}

/** The line stands above whatever the player is asked to do, never instead of it. */
function withRecovery(recovering: { untilMs: number } | undefined, step: ReactNode): ReactNode {
  if (recovering === undefined) return step;
  return (
    <>
      <RecoveringLine untilMs={recovering.untilMs} />
      {step}
    </>
  );
}

const CLOCK_TICK_MS = 200;
/** The session key chip counts days, hours and minutes, so it needs no faster clock. */
const KEY_CLOCK_TICK_MS = 10_000;
/** What on the table takes a tap of its own, so that it does not also close an upright phone's drawer. */
const FELT_CONTROLS = 'button, a, input, select, textarea, label, summary, [role="button"], [role="dialog"], [role="menu"], [data-term], .tp-panel-raised';
const DRAWER_WIDE = 1700;
/** The narrowest screen on which the sheet's strip says the last action before whose turn it is. */
const STRIP_BOTH_PX = 393;
/** The free claim sends test TEL, so no other chain has it. */
const ADIRI_CHAIN_ID = Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID);
const REMEMBERED_CONFIG_TEXT = "The table service is not answering. Your wallet exits and withdrawals still work.";

const laterResult = (a: HandResultView | null, b: HandResultView | null): HandResultView | null =>
  a === null ? b : b === null ? a : BigInt(a.handId) >= BigInt(b.handId) ? a : b;

const drawerPart = (testId: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

/** True once the browser has taken over. Everything time- or wallet-dependent renders after this, so the server and the first client render match. */
function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

const watchOpenSendsAndTime = (changed: () => void): (() => void) => {
  const stop = watchOpenSends(changed);
  const timer = setInterval(changed, 1000);
  return () => {
    stop();
    clearInterval(timer);
  };
};

/** One button's wallet request: numbered while it is open, so that a second press sends nothing and each request is timed afresh. */
function useButtonRequest() {
  const [request, setRequest] = useState(0);
  // The wait on the wallet itself, 0 while the request is with the server: only the wallet's silence points to the wallet app.
  const [asked, setAsked] = useState(0);
  const open = useRef(0);
  const count = useRef(0);
  /** The wallet has answered, although what follows the answer may still be running. */
  const done = useCallback((): void => {
    open.current = 0;
    setRequest(0);
    setAsked(0);
  }, []);
  const run = useCallback(
    async (ask: (onWallet: (waiting: boolean) => void) => unknown): Promise<void> => {
      if (open.current !== 0) return;
      const mine = ++count.current;
      open.current = mine;
      setRequest(mine);
      setAsked(mine);
      try {
        await ask((waiting) => {
          if (open.current === mine) setAsked(waiting ? ++count.current : 0);
        });
      } finally {
        if (open.current === mine) done();
      }
    },
    [done],
  );
  return { waiting: request !== 0, slow: useSilentWallet(asked), run, done };
}

/** `initialNumber`: the number the server read for this table, shown until the table's own state is there. */
export function TablePage({ tableId, initialMe = null, meKnown = true, initialNumber }: { tableId: number; initialMe?: MyAccount | null; meKnown?: boolean; initialNumber?: number }) {
  const mounted = useMounted();
  useVisibleHeight();
  return (
    <div className={`tp ${styles.shell}`} data-testid="table-page">
      {mounted ? <LiveTable tableId={tableId} initialMe={initialMe} meKnown={meKnown} initialNumber={initialNumber} /> : <TableLoading bar />}
    </div>
  );
}

function LiveTable({ tableId, initialMe, meKnown, initialNumber }: { tableId: number; initialMe: MyAccount | null; meKnown: boolean; initialNumber?: number }) {
  const reconnectRef = useRef<() => void>(() => undefined);
  const { config, error: configLoadError, remembered, reload: reloadConfig } = useTableConfig(tableId, () => reconnectRef.current());
  // The server may not have read the chain for this page load: set while rendering, so no child formats amounts before it.
  if (config !== null && !displayChainKnown()) setDisplayChain(config.chainId);
  const configError = remembered ? REMEMBERED_CONFIG_TEXT : configLoadError;
  const [sitSeat, setSitSeat] = useState<number | null>(null);
  const [sitting, setSitting] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("cashier");
  const fullBar = useWindowAtLeast(FULL_BAR_PX);
  const stripRoom = useWindowAtLeast(STRIP_BOTH_PX);
  const [portrait, setPortrait] = useState(false);
  // A phone on its side.
  const [flat, setFlat] = useState(false);
  const { settings, update } = useTableSettings();
  const { muted, toggleMuted } = useMuted(settings, update);
  const notifyRef = useRef<(text: string) => void>(() => undefined);

  useEffect(() => {
    setDrawerOpen(window.innerWidth >= DRAWER_WIDE);
    const query = window.matchMedia(PHONE_QUERY);
    const onChange = (): void => setPortrait(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    const flatQuery = window.matchMedia(FLAT_QUERY);
    const onFlat = (): void => setFlat(flatQuery.matches);
    onFlat();
    flatQuery.addEventListener("change", onFlat);
    return () => {
      query.removeEventListener("change", onChange);
      flatQuery.removeEventListener("change", onFlat);
    };
  }, []);

  const session = useWalletSession(config, initialMe, remembered, meKnown);
  const { chain, account, sessionKey, refresh } = session;
  const probes = useMemo(() => (config ? viewProbes(config) : {}), [config]);
  const onSettled = useCallback(() => void refresh(), [refresh]);
  const txs = useTxList(session.provider, account, onSettled, session.ensureChain, config?.chainId ?? null, probes, chain?.reader ?? null, true);
  const signingIn = useButtonRequest();
  const switching = useButtonRequest();
  const renewing = useButtonRequest();
  // The renewal's own record has its hash once the wallet has answered; the wait for a block is not a wait for the wallet.
  const renewAfter = useRef(0);
  const renewSent = renewing.waiting && txs.txs.some((t) => t.id > renewAfter.current && t.label === "Renew session key" && t.hash !== null);
  // A renewal the chain has not answered yet, also one restored after a reload: a press would send it again.
  const renewalOnItsWay = txs.txs.some((t) => t.label === "Renew session key" && t.status === "sent" && t.hash !== null && !t.unwatched);
  const { done: renewAnswered } = renewing;
  useEffect(() => {
    if (renewSent) renewAnswered();
  }, [renewSent, renewAnswered]);
  const staleSeen = useRef<string | null>(null);
  // The server behind this URL was replaced (its hello names other contracts than the loaded config): load the new config once, then reconnect.
  const onStale = useCallback((hello: { chainId: number; handLedger: string }) => {
    const key = `${hello.chainId}:${hello.handLedger}`;
    if (staleSeen.current === key) {
      notifyRef.current("This page's table settings do not match the table service. Reload the page.");
      return;
    }
    staleSeen.current = key;
    notifyRef.current("The table restarted, so this page reloaded its settings and is checking your session key again.");
    reloadConfig();
  }, [reloadConfig]);
  // What the page reads the chain through: the wallet, or the public node in a browser without one.
  const tableReads = chain ?? session.playChain ?? null;
  const socket = useTableSocket({
    wsUrl: config?.wsUrl ?? null,
    table: tableId,
    owner: account,
    sessionKey,
    chain: tableReads,
    expected: config ? { chainId: config.chainId, handLedger: config.contracts.handLedger } : null,
    onStale,
  });
  reconnectRef.current = socket.reconnect;
  const router = useRouter();
  const [keyPromptDismissed, setKeyPromptDismissed] = useState(false);
  const rawState = socket.state;
  // The picture of a hand that just finished is held while its result plays; the raw state, hole cards and seed requests are never delayed.
  const rawResult = laterResult(rawState?.lastResult ?? null, socket.result);
  const rawTurn = rawState?.hand?.turn ?? null;
  const myTurnNow = rawTurn !== null && session.me?.profile != null && rawState?.seats.find((x) => x.seat === rawTurn.seat)?.username === session.me.profile.username;
  // While I may still show or muck the hand that just ended, its picture stays longer.
  const [muckedHand, setMuckedHand] = useState<string | null>(null);
  const myName = session.me?.profile?.username ?? null;
  const seated = myName !== null && rawState?.seats.some((x) => x.username === myName) === true;
  const choosing = seated && socket.authed && muckedHand !== rawResult?.handId && choiceOpen(rawResult, resultSeatOf(rawResult, myName), settings.afterHand);
  const held = useHeldTable(rawState, socket.hole, rawResult, undefined, myTurnNow, choosing);
  const state = held.state;
  const trackerRef = useRef(emptyTracker());
  const tracker = useMemo(() => {
    if (state) trackerRef.current = trackState(trackerRef.current, state);
    return trackerRef.current;
  }, [state]);
  const spoken = useMemo(() => (held.runout ? withoutFreshStreets(tracker) : tracker), [tracker, held.runout]);
  const hole = held.hole;

  const commitment = useCommitmentCheck(tableReads, hole);

  const username = session.me?.profile?.username ?? null;
  const chatSeated = rawState !== null && username !== null && holdsSeat(rawState, username);
  const { chat, shown: chatShown, unread, markRead, hidden, hide, showAll, tabs: chatRooms } = useChatRoom(username, drawerOpen && drawerTab === "chat", { table: tableId, seated: chatSeated });
  const speech = useSpeech(chatShown, chat.phase === "on", chat.historyTop);
  const mySeatView = state && username ? state.seats.find((s) => s.username === username) : undefined;
  const mySeat = mySeatView?.seat ?? null;
  useTurnTitle(mySeat !== null && state?.hand?.turn?.seat === mySeat && state.hand.turn.received !== true);
  useWakeLock(mySeat !== null && settings.keepAwake);
  const myPendingBuyIn = state && username ? state.pending.some((p) => p.kind === "buyIn" && p.username === username) : false;
  // Table actions are signed with the session key, so they do not need the wallet to be on the table chain.
  const ready = session.decision === "ready" && sessionKey !== null && account !== null;
  const signer = useMemo<Signer | null>(() => (ready && config ? { config, sessionKey, owner: account } : null), [ready, config, sessionKey, account]);
  const noticeHand = rawState?.hand?.handId ?? null;
  const local = useLocalNotice(noticeHand);
  const { raise: notify, clear: clearLocal } = local;
  notifyRef.current = notify;
  const closeSit = useCallback(() => setSitSeat(null), []);
  const { send } = socket;
  const act = useMemo(
    () => tableActions({ tableId, state: rawState, signer, send, chain, txs, notify, notifyLeave: (text) => notify(text, "leave-direct"), closeSit }),
    [tableId, rawState, signer, send, chain, txs, notify, closeSit],
  );
  // The handlers below stay the same function for the life of the page and always use the newest actions.
  const actRef = useRef(act);
  actRef.current = act;
  // My last action that was sent: its tag stands at my seat until the table shows it, or anything says it may not.
  const [press, setPress] = useState<{ handId: string; seq: number; tag: ActionTag; noticeSeq: number } | null>(null);
  const pressFacts = useRef({ hand: state?.hand, me: mySeatView, noticeSeq: socket.noticeSeq });
  pressFacts.current = { hand: state?.hand, me: mySeatView, noticeSeq: socket.noticeSeq };
  const onAct = useCallback<ActionAreaProps["onAct"]>(async (a, n, shown, queued) => {
    const { hand, me, noticeSeq } = pressFacts.current;
    const sent = await actRef.current.act(a, n, shown, queued);
    if (sent && hand && me) setPress({ handId: shown.handId, seq: shown.seq, tag: ownPending(a, n, hand, me), noticeSeq });
    return sent;
  }, []);
  useEffect(() => {
    if (!socket.connected) setPress(null);
  }, [socket.connected]);
  const pressTurn = state?.hand?.turn ?? null;
  const pendingAction = press !== null && socket.connected && socket.noticeSeq === press.noticeSeq && state?.hand?.handId === press.handId && pressTurn?.seq === press.seq && pressTurn.seat === mySeat ? press.tag : null;
  const blocked = signer === null ? null : !socket.connected ? "Reconnecting to the table..." : socket.proving ? "Proving your session key..." : null;
  // Set by Leave, Leave from my wallet and Force exit: a seat then held for me is given up, not bought into.
  // It holds the hand the press was made in ("" between hands), until I am dealt into a later one.
  const choseToLeave = useRef<string | null>(null);
  const handRef = useRef("");
  handRef.current = noticeHand ?? "";
  const hideTips = useCallback((): void => update({ explainOptions: false }), [update]);
  const saveAutoTopUp = useCallback((autoTopUp: boolean): void => update({ autoTopUp }), [update]);
  const game = useTableEvent(tableId, rawState, socket.notice, socket.noticeSeq);
  // A tournament takes no top-up, so its table's holds are not looked at.
  const topUp = useTopUp({ tableId, state: game.tournament ? null : rawState, username, ready: signer !== null && socket.authed, lobby: session.lobby, noticeSeq: socket.noticeSeq, auto: settings.autoTopUp, waiting: held.runout || held.holding || held.state?.hand?.handId !== rawState?.hand?.handId, left: choseToLeave, saveAuto: saveAutoTopUp, actions: actRef });
  const rememberAmount = topUp.remember;
  // One buy-in sheet at a time: the popup takes the place of an open sit sheet.
  useEffect(() => {
    if (topUp.popup) closeSit();
  }, [topUp.popup, closeSit]);
  // The presses that may stand, so that a refused wallet exit takes back only its own mark.
  const leavePresses = useRef(0);
  const onLeave = useCallback((): void => {
    leavePresses.current += 1;
    choseToLeave.current = handRef.current;
    void actRef.current.leave().then((sent) => {
      if (sent) setLeaving(true);
      else choseToLeave.current = null;
    });
  }, []);
  const onConfirmSit = useCallback((seat: number, wei: bigint): Promise<void> => {
    return actRef.current.sit(seat, wei).then((sent) => {
      if (!sent) return;
      rememberAmount(wei);
      setSitting(seat);
    });
  }, [rememberAmount]);
  const seatClaim = useSeatClaim({ tableId, state: rawState, username, account, ready: signer !== null && socket.authed, lobby: session.lobby, noticeSeq: socket.noticeSeq, serverError: socket.noticeCode !== null, buyIn: onConfirmSit, askAmount: setSitSeat });
  const rememberClaim = seatClaim.remember;
  const rawRef = useRef(rawState);
  rawRef.current = rawState;
  // On a bot's seat the sit panel asks for the seat; the buy-in follows once a seat is held.
  const onConfirmPanel = useCallback((seat: number, wei: bigint): void => {
    const now = rawRef.current;
    if (now?.claims === undefined || !now.seats.some((s) => s.seat === seat && s.bot)) return void onConfirmSit(seat, wei);
    const claimId = newClaimId();
    if (actRef.current.claimSeat(seat, claimId)) rememberClaim(wei, claimId);
  }, [onConfirmSit, rememberClaim]);
  // A wallet exit that sent nothing chose nothing: what stood before the press stands again.
  const leaveByWallet = useCallback((exit: () => Promise<boolean>): void => {
    const before = choseToLeave.current;
    const press = ++leavePresses.current;
    choseToLeave.current = handRef.current;
    void exit().then((sent) => {
      // A later press stands: its mark is not this one's to take back.
      if (sent || leavePresses.current !== press) return;
      choseToLeave.current = before;
      // Taken back, so an earlier prompt that is still open counts as the last press again.
      leavePresses.current -= 1;
    });
  }, []);
  const onLeaveDirect = useCallback((): void => {
    clearLocal();
    leaveByWallet(actRef.current.leaveDirect);
  }, [clearLocal, leaveByWallet]);
  const onVoid = useCallback((openHand: bigint | null) => void actRef.current.voidStalled(openHand), []);
  const onStartVote = useCallback((motion: Motion): void => actRef.current.startVote(motion), []);
  const onCastVote = useCallback((voteId: string, yes: boolean): void => actRef.current.castVote(voteId, yes), []);
  // The server checks the admin pass itself: this only chooses which buttons are shown.
  const isHost = socket.host === true;
  const onHostAct = useCallback((action: HostAction): void => {
    if (send({ type: "hostAct", table: tableId, act: action }) === false) notify(NOT_CONNECTED);
  }, [send, tableId, notify]);
  // A right-click menu offers only the two bot actions, which a vote and the host share.
  const onMenuPick = useCallback((motion: Motion): void => (isHost && motion.kind !== "raiseBlinds" ? onHostAct(motion) : onStartVote(motion)), [isHost, onHostAct, onStartVote]);
  // The menu of a right-click: on a bot (it has its name) or on an empty seat.
  const [botMenu, setBotMenu] = useState<BotMenuAt | SeatMenuAt | null>(null);
  const closeBotMenu = useCallback(() => setBotMenu(null), []);
  const onSeatMenu = useCallback((seat: number, x: number, y: number): void => setBotMenu({ seat, x, y }), []);
  const seatsRef = useRef(rawState?.seats);
  seatsRef.current = rawState?.seats;
  const onBotMenu = useCallback((seat: number, x: number, y: number): void => {
    const bot = seatsRef.current?.find((s) => s.seat === seat && s.bot);
    if (bot !== undefined) setBotMenu({ seat, username: bot.username, x, y });
  }, []);
  // The menu is about one bot: when that bot has gone, so has the menu.
  const menuFor = botMenu !== null && "username" in botMenu && rawState?.seats.some((s) => s.seat === botMenu.seat && s.bot && s.username === botMenu.username) ? botMenu : null;
  // Votes are never held back with the finished hand: they run on the newest state.
  const votes = rawState?.votes && !game.tournament ? allVotes(rawState.votes) : null;
  const voteNote = useVoteNote(votes);
  const voteWaits = votes !== null && votes.open !== null && mineOf(votes.open, session.me?.profile?.username ?? null) === "open";
  // The house bots of the table; absent from an older table service. The menu of an empty seat goes when the seat is no longer free.
  const bots = rawState?.bots;
  const seatMenuFor =
    botMenu !== null && !("username" in botMenu) && bots !== undefined && bots.max > 0 && !bots.seats.includes(botMenu.seat) && !rawState?.holds?.some((h) => h.seat === botMenu.seat) && !rawState?.seats.some((s) => s.seat === botMenu.seat) && !rawState?.pending.some((p) => p.kind === "buyIn" && p.seat === botMenu.seat) ? botMenu : null;
  // A seat that is now kept for a bot can no longer be bought into.
  const sitSeatKept = sitSeat !== null && bots?.seats.includes(sitSeat) === true;
  useEffect(() => {
    if (sitSeatKept) closeSit();
  }, [sitSeatKept, closeSit]);
  const onForceExit = useCallback((): void => leaveByWallet(actRef.current.forceExit), [leaveByWallet]);

  const onShowCards = useCallback((handId: string, cards: [boolean, boolean]): boolean => {
    if (!cards[0] && !cards[1]) setMuckedHand(handId);
    return actRef.current.showCards(handId, cards);
  }, []);

  // While an all-in hand's last cards still turn over, its result waits and the one before it stays.
  const lastShownResult = useRef<HandResultView | null>(null);
  const resultWaits = held.runout && rawResult !== null && rawResult.handId === state?.hand?.handId;
  const result = resultWaits ? lastShownResult.current : rawResult;
  useEffect(() => {
    lastShownResult.current = result;
  }, [result]);
  // My row of the result, which may be another seat than mine now. Showing still needs a seat.
  const myResultSeat = resultSeatOf(result, username);
  useAutoShow(result, mySeat === null ? null : myResultSeat, settings.afterHand === "show" && socket.authed, onShowCards);
  useAutoMuck(result, mySeat === null ? null : myResultSeat, settings.afterHand === "muck" && socket.authed, onShowCards);
  const readChain = useMemo(() => chain ?? (config ? publicChain(config) : null), [chain, config]);
  // The newest notice wins: one from the server ends a local one raised before it.
  useEffect(() => {
    if (socket.notice !== null) clearLocal();
  }, [socket.notice, socket.noticeSeq, clearLocal]);
  const localShown = local.shown?.text ?? null;
  // "Prove your session key" is over once the socket reports the key proven again.
  const authResolved = useAuthResolved(socket.noticeCode, socket.noticeSeq, socket.authed);
  // "You were removed from the table" is over once the player sits again.
  const removalResolved = useRemovalResolved(socket.noticeCode, socket.noticeSeq, mySeat !== null);
  // The player closed this removal notice; a later one has a new number and shows.
  const [dismissedSeq, setDismissedSeq] = useState<number | null>(null);
  const socketNotice = authResolved || removalResolved || socket.noticeSeq === dismissedSeq || game.quiet(socket.notice) ? null : socket.notice;
  const socketShown = useExpiringNotice(socketNotice, socketNotice !== null && isStickyNotice(socketNotice, socket.noticeCode), noticeHand, NOTICE_MS, socket.noticeSeq);
  // Numbers the finished sign-in and network presses: a second press that ends in the same words as the first shows them again.
  const [walletPresses, setWalletPresses] = useState(0);
  const walletHandoff = useWalletHandoff();
  const { appLink, takeLateWallet, holding } = useAppLink({ connectsHere: true, chainId: config?.chainId ?? null, chainPending: config === null });
  const askToSignIn = async (onWallet: (waiting: boolean) => void): Promise<void> => {
    walletHandoff.clear();
    try {
      if (!(await walletForSignIn(session.provider, walletHandoff.connect)).provider) return walletHandoff.handOff();
    } catch (cause) {
      notify(walletErrorText(cause, "Could not connect to MetaMask. Please try again."));
      return;
    }
    await session.signIn(onWallet);
    setWalletPresses((n) => n + 1);
  };
  // Opened from the MetaMask link. Who is signed in must be known first, and the table's network too.
  useAutoSignIn(() => signingIn.run(askToSignIn), { ready: config !== null && (meKnown || session.me !== null), signedIn: session.me !== null, giveUp: !meKnown && session.me === null });
  const sessionShown = useExpiringNotice(session.error, session.error !== null && isStickyNotice(session.error, null), noticeHand, NOTICE_MS, walletPresses);
  const notice = localShown ?? socketShown ?? sessionShown;
  const phase = connectionPhase({ connected: socket.connected, attempts: socket.attempts, hasState: rawState !== null, configError });
  const halted = state?.status === "halted";
  const connectState = !session.provider ? "spectator" : !session.me ? "needs-sign-in" : !session.me.profile ? "needs-profile" : !session.chainOk ? "wrong-network" : session.decision === "ready" ? "ready" : "needs-session-key";
  const activeRdns = session.wallets.find((w) => w.provider === session.provider)?.info.rdns ?? null;

  // A signed-in player with no seat needs the cashier first, so the docked drawer opens on it by itself, and closes once they sit.
  // On a narrow screen the drawer is a sheet over the table and never opens by itself.
  const needsCashier = session.me?.profile != null && mySeat === null && state !== null && !topUp.holding;
  useEffect(() => {
    if (window.innerWidth >= DRAWER_WIDE) return;
    if (needsCashier && window.innerWidth < FULL_BAR_PX) return;
    setDrawerOpen(needsCashier);
    if (needsCashier) setDrawerTab("cashier");
  }, [needsCashier]);
  useEffect(() => {
    if (!fullBar) setDrawerOpen(false);
  }, [fullBar]);

  // A signed-in player with no profile cannot sit: take them to pick a username at once, and back here afterwards.
  const welcomeUrl = `/welcome?next=${encodeURIComponent(`/table/${tableId}`)}`;
  const needsProfile = session.me !== null && !session.me.profile;
  const redirected = useRef(false);
  useEffect(() => {
    if (!needsProfile || redirected.current) return;
    redirected.current = true;
    router.replace(welcomeUrl);
  }, [needsProfile, router, welcomeUrl]);

  const keyDecision = session.me?.profile && session.chainOk && !keyPromptDismissed ? session.decision : null;
  // While the service is down the wallet's account may be there without a sign-in: withdrawals need no more than that.
  const walletOnly = remembered && session.me === null && session.account !== null;
  // A browser with no wallet has no cashier: everything in it is sent by a wallet.
  const hasCashier = config !== null && (session.me?.profile != null || walletOnly) && session.account !== null && session.walletMissing !== true;
  const walletMissing = session.walletMissing === true && session.me?.profile != null;
  // The network is only a wallet's matter: without one to reach, there is none to be wrong or to switch.
  const needsNetwork = session.me?.profile != null && !session.chainOk && (session.provider !== null || remoteWalletUsable());
  const cashierOpen = drawerOpen && hasCashier;
  // The control that had the focus when the drawer opened gets it back when the player closes the drawer.
  const opener = useRef<HTMLElement | null>(null);
  // The menu comes back on the tab the player left, and a closed drawer hands the focus to the button of what it showed.
  const menuTab = useRef<DrawerTab>("cashier");
  const shownTab = useRef<DrawerTab>("cashier");
  useEffect(() => {
    shownTab.current = drawerTab;
    if (drawerTab !== "chat") menuTab.current = drawerTab;
  }, [drawerTab]);
  const openDrawerAt = useCallback((tab: DrawerTab, focusOn: string = `drawer-tab-${tab}`, scrollTo: string | null = null): void => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("#table-drawer") === null) opener.current = active === document.body ? null : active;
    setDrawerOpen(true);
    setDrawerTab(tab);
    setTimeout(() => {
      drawerPart(focusOn)?.focus();
      if (scrollTo === null) return;
      const part = drawerPart(scrollTo);
      // A part that keeps its content in a fold shows it when a control leads to it.
      const fold = part?.querySelector("details");
      if (fold) fold.open = true;
      part?.scrollIntoView?.({ block: "start" });
    }, 50);
  }, []);
  const closeDrawer = useCallback((): void => {
    setDrawerOpen(false);
    setTimeout(() => {
      const back = opener.current;
      opener.current = null;
      back?.focus();
      // The opener may be gone (the Receipt chip, a dismissed prompt) or never have had the focus: then the bar's own button takes it.
      if (back === null || document.activeElement !== back) drawerPart(shownTab.current === "chat" ? "open-chat" : "toggle-drawer")?.focus();
    }, 0);
  }, []);
  // The free chips are offered where a new player finds out that they need them.
  const network = config?.chainId === ADIRI_CHAIN_ID ? networkForChain(config.chainId) : null;
  const claims = network !== null && session.me?.profile != null;
  const faucet = useFaucet(session.me?.address ?? null, { enabled: claims, onClaimed: onSettled });
  const claim = useMemo(() => (claims && network !== null ? { ...faucet, network } : null), [claims, network, faucet]);
  const minBuyIn = state?.rules.minBuyIn;
  const missing = mySeat === null && minBuyIn !== undefined ? (missingFor(parseWeiString(minBuyIn), session) ?? 0n) : 0n;
  const botSeats = takeableSeats(rawState, heldForOthers(rawState, username));
  // A bot's seat that can be taken is a seat to pick.
  // A seat kept for a bot is as taken as a seat with someone in it.
  const keptSeats = rawState?.bots?.seats.filter((n) => !rawState.seats.some((s) => s.seat === n)).length ?? 0;
  const tableFull = state !== null && state.seats.length + keptSeats >= state.rules.maxSeats && botSeats.length === 0;
  const canSit = ready && username !== null && mySeat === null && !myPendingBuyIn && !topUp.busy && !game.noEntry;
  const takeSeats = canSit && sitting === null && !seatClaim.busy ? botSeats : [];
  // For the invite panel: the seats a friend could take, and whether the turn is mine (the panel then closes).
  // Taken: a seat with someone in it, one kept for a bot or held for someone else, and one a buy-in is on its way to (named or not).
  const joins = state?.pending.filter((p) => p.kind === "buyIn") ?? [];
  const takenSeats = new Set([...(state?.seats.map((s) => s.seat) ?? []), ...joins.flatMap((p) => (p.seat === null ? [] : [p.seat])), ...(rawState?.bots?.seats ?? []), ...heldForOthers(rawState, username)]);
  botSeats.forEach((n) => takenSeats.delete(n));
  const freeSeats = state === null ? null : Math.max(0, state.rules.maxSeats - takenSeats.size - joins.filter((p) => p.seat === null).length);
  const myTurn = mySeat !== null && state?.hand?.turn?.seat === mySeat;
  const claimFirst = missing > 0n && claim !== null && claimOpen(claim);
  // On a narrow screen the amount field does not take the focus: the phone's keyboard would cover the Add button.
  const addFocus = fullBar ? "add-tel-amount" : "add-tel-button";
  const openCashier = useCallback((): void => {
    setKeyPromptDismissed(true);
    // With nothing to add yet, the claim at the top of the cashier comes first.
    openDrawerAt("cashier", addFocus, claimFirst ? "cashier-claim" : fullBar ? null : "add-tel-field");
  }, [openDrawerAt, addFocus, claimFirst, fullBar]);
  const sitToCashier = useCallback((): void => {
    closeSit();
    openCashier();
  }, [closeSit, openCashier]);
  // The prompt stays out of sight while the drawer with the cashier is open, so asking for it then leads to the cashier's own button.
  const askForKey = useCallback((): void => {
    setKeyPromptDismissed(false);
    // With no wallet there is no prompt: the cashier says what this browser lacks.
    if (cashierOpen || walletMissing) openDrawerAt("cashier", drawerPart("renew-session-key") ? "renew-session-key" : addFocus);
  }, [cashierOpen, walletMissing, openDrawerAt, addFocus]);
  const dismissKeyPrompt = useCallback(() => setKeyPromptDismissed(true), []);
  const openSettings = useCallback(() => openDrawerAt("settings"), [openDrawerAt]);
  const chatOpen = drawerOpen && drawerTab === "chat";
  // On a narrow screen the field does not take the focus: the phone's keyboard would cover the messages.
  // The table's room has no field for somebody without a seat.
  const chatFocus = chat.you === "ok" && fullBar && !(chatRooms?.tab === "table" && !chatRooms.seated) ? "chat-input" : undefined;
  const openChat = useCallback((): void => openDrawerAt("chat", chatFocus ?? "drawer-close"), [openDrawerAt, chatFocus]);
  const onToggleChat = useCallback((): void => (chatOpen ? closeDrawer() : openChat()), [chatOpen, closeDrawer, openChat]);
  const chatGlance = chat.phase === "on" ? { messages: chatShown, unread, onOpen: openChat, labelGlobal: chatRooms !== null } : null;
  const openReceipt = useCallback(() => openDrawerAt("receipt"), [openDrawerAt]);
  const openTrustFacts = useCallback(() => openDrawerAt("help", undefined, "trust-note"), [openDrawerAt]);
  const openHandRanks = useCallback(() => openDrawerAt("help", undefined, "hand-ranks"), [openDrawerAt]);
  // The bar's button is the cashier's; on a narrow screen it is the menu, which comes back on the tab the player left.
  const onToggleDrawer = useCallback((open: boolean): void => (open ? openDrawerAt(fullBar ? "cashier" : menuTab.current) : closeDrawer()), [openDrawerAt, closeDrawer, fullBar]);
  const profilePrompt = useMemo(
    () =>
      needsProfile ? (
        <span className={styles.pickBar} data-testid="pick-username-bar">
          Pick a username to sit at this table.
          <Link href={welcomeUrl} className="tp-btn primary" data-testid="pick-username">
            Pick a username
          </Link>
        </span>
      ) : null,
    [needsProfile, welcomeUrl],
  );

  // Sitting and leaving show at once and end when the state confirms, when a refusal comes back, or after a while.
  useEffect(() => {
    if (mySeat !== null) setSitting(null);
    if (mySeat === null) setLeaving(false);
  }, [mySeat]);
  useEffect(() => {
    setSitting(null);
    setLeaving(false);
  }, [socket.notice, socket.noticeSeq]);
  useEffect(() => {
    if (sitting === null) return;
    const timer = setTimeout(() => setSitting(null), 30000);
    return () => clearTimeout(timer);
  }, [sitting]);

  // With nobody seated and no hand in play the last result is nobody's news: the felt and the dock drop it, the Receipt tab keeps it.
  // A player who sits alone may be new to the table: they see only a result that settled while this page was open. The first state's
  // last result is the one that had settled before.
  const openedAt = useRef<string | null | undefined>(undefined);
  if (openedAt.current === undefined && rawState !== null) openedAt.current = rawState.lastResult?.handId ?? null;
  const staleAlone = state !== null && state.hand === null && mySeat !== null && state.seats.length === 1 && result?.handId === openedAt.current;
  const feltResult = staleAlone || (state !== null && state.hand === null && state.seats.length === 0) ? null : result;
  // Sitting alone hides an old result line, but that hand can still be shown or mucked.
  const choiceResult = feltResult ?? (staleAlone ? result : null);
  const shownHand = state?.hand ?? null;
  const ownHandTitle = useMemo(() => (hole && shownHand && !held.runout && hole.handId === shownHand.handId ? handTitle([...hole.cards, ...shownHand.board]) : null), [hole, shownHand, held.runout]);
  const ownHandName = useMemo(() => (hole && shownHand && !held.runout && hole.handId === shownHand.handId ? handName([...hole.cards, ...shownHand.board]) : null), [hole, shownHand, held.runout]);
  const resultText = useMemo(() => (feltResult ? resultLines(feltResult, myResultSeat).join(" ") : ""), [feltResult, myResultSeat]);
  const bigBlind = state?.rules.bigBlind;
  const logAmounts = useMemo(() => (bigBlind === undefined ? undefined : { units: settings.units, bigBlind }), [settings.units, bigBlind]);
  const log = useCallback((roomy: boolean) => <ActionLog key={roomy ? "column" : "strip"} tracker={spoken} defaultOpen={roomy && !portrait} amounts={logAmounts} />, [spoken, portrait, logAmounts]);
  // Only a running turn clock needs the fast tick.
  const turnRunning = shownHand?.turn != null;
  const walletLeave =
    local.shown?.action === "leave-direct" && session.walletMissing !== true ? (
      <button type="button" className="tp-btn small primary" onClick={onLeaveDirect} data-testid="notice-leave-direct">
        Leave from my wallet
      </button>
    ) : null;

  const botsWait = state !== null && state.houseBots > 0 && mySeat === null;
  // The service refuses a buy-in until it has accepted the session key, so Sit waits for that.
  const keyPending = ready && username !== null && mySeat === null && !socket.authed;
  const closedHint = game.noEntry && mySeat === null ? (session.me ? "Nobody new can sit down now. You are watching." : "You are watching.") : null;
  const hint = closedHint ?? (keyPending ? KEY_WAIT_TEXT : session.me && mySeat === null && session.decision === "first-time" ? `Add ${unitName()} to take a seat.` : !session.me
    ? botsWait ? "Sign in to take a seat. Bots join when you sit." : "You are watching. Sign in with your wallet to take a seat."
    : mySeat !== null ? "Waiting for your turn." : session.decision !== null && needsRenewal(session.decision) ? "Renew your session key to sit." : takeSeats.length > 0 ? "Pick a bot's seat to take." : tableFull && keptSeats > 0 ? "No seat is free right now." : botsWait ? "Pick an empty seat. Bots join when you sit." : "Pick an empty seat to sit.");
  // Not for a remembered player: theirs is the way back to the table.
  const noGame = state !== null && !remembered && mySeat === null && game.tournament && game.event === null;
  const panelShown = showsPanel(game, mySeat !== null);
  // The panel of a closed table holds the sign-in itself, so that there is one.
  const panelSignsIn = panelShown && !session.me && !remembered;
  // The service says so itself, or its own table list already shows it. A remembered list may be old, so it does not count.
  const unlisted = !remembered && config !== null && config.tables.length > 0 && !config.tables.some((t) => t.table === tableId);
  const noTable = rawState === null && (unlisted || socket.noticeCode === "UNKNOWN_TABLE");
  // What people call this table. Links and requests keep the id.
  const number = rawState ? (rawState.number ?? tableId) : (initialNumber ?? tableId);
  // An old link to a table that has been replaced leads to the one with its number. Asked once; an unread list changes nothing.
  const askedForNumber = useRef(false);
  useEffect(() => {
    if (!noTable || askedForNumber.current) return;
    askedForNumber.current = true;
    void loadTables()
      .then((tables) => {
        const to = Array.isArray(tables) ? replacedBy(tableId, tables) : null;
        if (to !== null) router.replace(`/table/${to}${window.location.search}`);
      })
      // The list cannot be read: the page goes on saying that there is no such table.
      .catch(() => undefined);
  }, [noTable, tableId, router]);

  // On the wide stage the corner belongs to the chat, so what the player must do first is asked where the action buttons are.
  const promptInBand = !portrait && state !== null && !remembered;
  // A button that opens a wallet request shows that it is waiting, and takes no second press meanwhile.
  const walletButton = (wait: ReturnType<typeof useButtonRequest>, request: Parameters<typeof wait.run>[0], testId: string, className: string, idle: string) => (
    <>
      <button type="button" className={className} onClick={() => void wait.run(request)} disabled={wait.waiting} aria-busy={wait.waiting} data-testid={testId}>
        {wait.waiting ? WAITING_LABEL : idle}
      </button>
      {wait.slow ? (
        <span className="t-small c-2" role="status">
          {WALLET_SILENT_TEXT}
        </span>
      ) : null}
    </>
  );
  const signInButton = (idle: string) => (
    <>
      {holding && !session.provider ? (
        <button type="button" className="tp-btn primary" disabled data-testid="connect-button">
          {idle}
        </button>
      ) : appLink !== null && !session.provider ? (
        <a
          className="tp-btn primary"
          href={appLink}
          onClick={(event) => {
            if (!takeLateWallet()) return walletHandoff.tapped(appLink);
            // Inside a wallet's browser the link would only load this page again.
            event.preventDefault();
            void signingIn.run(askToSignIn);
          }}
          data-testid="connect-button"
        >
          {idle}
        </a>
      ) : (
        walletButton(signingIn, askToSignIn, "connect-button", "tp-btn primary", idle)
      )}
      <WalletHandoff handoff={walletHandoff.handoff} />
    </>
  );
  const stalled = useSyncExternalStore(watchAppLink, walletStalled, () => false);
  // The question the reconnect itself asks, about any account's request. Asked again each second too: a lock also ends by time.
  const requestOpen = useSyncExternalStore(watchOpenSendsAndTime, anyOpenSend, () => false);
  const reconnect = async (): Promise<void> => {
    try {
      await reconnectRemoteWallet();
    } catch (cause) {
      notify(walletErrorText(cause, "Could not connect to MetaMask. Please try again."));
    }
  };
  const askToSwitch = async (): Promise<void> => {
    await session.switchChain(switching.done);
    setWalletPresses((n) => n + 1);
  };
  const switchButton = () => walletButton(switching, askToSwitch, "switch-network", "tp-btn chain", "Switch network");
  // A phone that connects from this browser can be signed in with the connection gone: then it is the wallet that is missing, not the network.
  // The words and the button apart: each place lays them out itself.
  const walletStep =
    session.me !== null && !session.provider && remoteWalletUsable()
      ? { text: "Your wallet is not connected in this browser.", button: walletButton(switching, askToSwitch, "reconnect-wallet", "tp-btn primary", "Reconnect MetaMask") }
      : { text: `Your wallet is not on ${session.networkName}.`, button: switchButton() };
  const stepPrompt = panelSignsIn ? null : !session.me ? (
    <WatchStep botsWait={botsWait} className={styles.pickBar!} button={signInButton("Sign in to play")}>
      {session.provider ? null : <Link href="/practice">Try a practice hand</Link>}
    </WatchStep>
  ) : needsNetwork ? (
    <span className={styles.pickBar}>
      {walletStep.text}
      {walletStep.button}
    </span>
  ) : null;
  // Until the first deposit no seat can be taken. This stays in view after the prompt is dismissed, on every screen size.
  const depositStep = claimFirst
    ? { text: `Get your free ${unitName()} to take a seat.`, button: `Get ${unitName()}` }
    : missing === 0n
      ? { text: `Add ${unitName()} to take a seat.`, button: `Add ${unitName()}` }
      : { text: claim !== null && claimOnItsWay(claim) ? `Your ${unitName()} will be here soon.` : `You need ${exactLabel(missing)} more to take a seat.`, button: "Open the cashier" };
  const depositPrompt =
    session.me?.profile && session.chainOk && session.decision === "first-time" && mySeat === null && hasCashier ? (
      <span className={styles.pickBar} data-testid="first-deposit-bar">
        {depositStep.text}
        <button type="button" className="tp-btn primary" onClick={openCashier} data-testid="first-deposit-button">
          {depositStep.button}
        </button>
      </span>
    ) : null;
  const cancelClaim = (): void => {
    actRef.current.releaseSeat();
    seatClaim.forget();
  };
  // Neither line is for a viewer who has a seat; the held line also waits while a buy-in just sent is unanswered.
  const claimText =
    mySeat !== null ? null : seatClaim.waiting !== null ? `Seat ${seatClaim.waiting + 1} is yours after this hand.` : seatClaim.heldSeat !== null && sitting === null ? `Seat ${seatClaim.heldSeat + 1} is held for you.` : null;
  const claimBar =
    claimText !== null ? (
      <span className={styles.pickBar}>
        <span role="status" data-testid="seat-claim-status">
          {claimText}
        </span>
        <button type="button" className="tp-btn quiet" onClick={cancelClaim} data-testid="seat-claim-cancel">
          Cancel
        </button>
      </span>
    ) : null;
  const needsAccountStep = !noTable && !walletOnly && !panelSignsIn && (!session.me || !session.me.profile || needsNetwork);
  // The lobby balance and a session key play without a wallet; only when they do not reach a seat is one asked for.
  const noWalletStep =
    walletMissing && mySeat === null && session.decision !== null && (session.decision !== "ready" || (session.lobby !== null && minBuyIn !== undefined && session.lobby < parseWeiString(minBuyIn))) ? <NoWalletStep className={styles.pickBar} /> : null;
  // An empty seat that cannot be sat in yet leads to the step that comes first.
  const onEmptySeat = (): void => {
    // Not yet known who is signed in, or the service cannot say: a remembered player is not sent to sign in.
    if (!session.me && (remembered || session.meUnknown?.())) return;
    if (!session.me) return router.push(`/login?next=${encodeURIComponent(`/table/${tableId}`)}`);
    if (!session.me.profile) return router.push(welcomeUrl);
    if (needsNetwork) return void switching.run(askToSwitch);
    if (walletMissing || session.decision === "first-time") return openCashier();
    if (session.decision !== "ready") askForKey();
  };
  const emptySeatRef = useRef(onEmptySeat);
  emptySeatRef.current = onEmptySeat;
  const tapEmptySeat = useCallback((): void => emptySeatRef.current(), []);
  // On a phone the sign-in card would lie over the felt, so its content stands in the action area instead. Only without a seat and
  // without a claim line or the top-up bar: the area shows one prompt, and none on a seated player's turn or between hands, so the
  // step would be lost.
  const stepInBand = portrait && mySeat === null && claimText === null && !topUp.bar;
  const accountStep =
    !stepInBand || !needsAccountStep ? null : !session.me && remembered ? (
      <span className={styles.pickBar}>
        <span>Connect your wallet to leave the table or withdraw.</span>
        {signInButton("Connect your wallet")}
      </span>
    ) : !session.me ? (
      <WatchStep botsWait={botsWait} className={styles.signInBar!} button={signInButton("Sign in to play")} />
    ) : !session.me.profile ? (
      <p data-testid="needs-profile">
        Pick a username and country to sit at a table. <Link href={welcomeUrl}>Finish setup</Link>
      </p>
    ) : (
      <span className={styles.pickBar}>
        {walletStep.text}
        {walletStep.button}
        {/* Here the invite shares the button's row, so the band does not grow by a line. */}
        <InviteAction table={tableId} testId="band-invite" className="tp-btn small quiet" />
      </span>
    );
  // In the action area the invite is for a signed-in viewer of whom nothing else is asked. The wrong network does not count.
  const bandInvite = !noGame && session.me !== null && profilePrompt === null && !topUp.bar && depositPrompt === null && accountStep === null && noWalletStep === null;
  // A tournament's table with no game, ahead or ended, offers nothing to somebody without a seat but the other tables.
  // A wrong network is still said: the cashier's Withdraw needs the right one.
  const noGameBar = noGame ? (
    <span className={portrait ? styles.signInBar : styles.pickBar}>
      {game.unknown ? null : <span>No tournament is planned here.</span>}
      <Link href="/#tables" className="tp-btn primary" data-testid="other-tables">
        Other tables
      </Link>
      {needsNetwork ? walletStep.button : null}
    </span>
  ) : null;
  // A signed-out visitor on an upright phone follows the hand under the felt: the log has no column there.
  const watchLog = stepInBand && !flat && needsAccountStep && !session.me && !remembered ? <WatchLog tracker={spoken} amounts={logAmounts} /> : null;
  // On a bot's seat the sit panel asks for the seat, so it says that instead of "sit".
  const claimingSeat = sitSeat !== null && rawState?.claims !== undefined && rawState.seats.some((s) => s.seat === sitSeat && s.bot);
  const connectionText =`${socket.connected ? "Connected to the table." : "Connecting to the table..."} ${account ? `Wallet connected${socket.authed ? " and session key proven" : ""}.` : "Watching as a spectator."}`;
  // Where nobody can sit and no game is planned a key plays no part, and a withdrawal is the wallet's own transaction: no renewal is offered.
  const barStatus = { me: session.me, lobby: session.lobby, decision: noGame && session.decision !== null && needsRenewal(session.decision) ? null : session.decision, keyExpiry: session.keyExpiry ?? null, onRenewKey: askForKey, returnTo: `/table/${tableId}` };
  const upright = portrait && !flat;
  // A seated player on an upright phone can still act, so the account step is a strip over the felt's room, never a card on the felt.
  const stepStrip = upright && mySeat !== null && needsAccountStep;
  const howButton = (className: string) => (
    <button type="button" className={className} onClick={openTrustFacts} data-testid="how-it-works">
      How this table works
    </button>
  );
  // An upright phone's drawer leaves the table in view: a tap on bare felt closes it, one on a control of the table works at once.
  const onFeltTap = (event: { target: EventTarget }): void => {
    if (!upright || !drawerOpen || (event.target as Element).closest(FELT_CONTROLS)) return;
    closeDrawer();
  };
  const newest = upright && state?.hand ? spoken.entries.findLast((e) => e.type === "action") : undefined;
  const newestLine = newest?.type === "action" ? `${newest.username} ${logAmounts?.units === "bb" ? tagLabel(newest.tag, (wei) => amountText(wei, logAmounts).text) : newest.tag.text}` : "";
  const turn = state?.hand?.turn;
  // The strip under an upright phone's sheet: there while a hand is on, gone once its result shows.
  const stripHand = state?.hand && !(result !== null && state.hand.handId === result.handId) ? state.hand : null;
  const turnName = turn ? state?.seats.find((s) => s.seat === turn.seat)?.username : undefined;
  // Who is to act is always there; the last action goes before it where the strip has the room beside five board cards.
  const lastFirst = stripRoom && newestLine !== "";
  const toAct =
    myTurn && turn ? (
      <span className={styles.stripTurn}>Your turn</span>
    ) : turnName ? (
      <span className={styles.stripTurn}>
        <span className={styles.stripName}>{turnName}</span>
        {"'s turn"}
      </span>
    ) : null;
  const stripLine =
    toAct === null ? (
      newestLine
    ) : (
      <>
        {lastFirst ? <span className={styles.stripLast}>{`${newestLine} · `}</span> : null}
        {toAct}
      </>
    );
  const sheet = upright
    ? {
        turnDeadlineMs: myTurn && turn ? turnDeadlineMs(turn) : null,
        line: stripLine,
        hand: stripHand ? { pot: logAmounts ? amountText(stripHand.pot, logAmounts).text : "", board: stripHand.board, twoColor: settings.deck === "2c" } : null,
      }
    : null;
  // On an upright phone the account row is in Settings, unless the session key is about to end: then it stays at the drawer's top.
  const phoneStatus = (place: "top" | "settings") => (
    <Ticker everyMs={KEY_CLOCK_TICK_MS}>
      {(nowMs) => {
        const nowSeconds = Math.floor(nowMs / 1000);
        const tone = keyChip(barStatus.decision, barStatus.keyExpiry, nowSeconds)?.tone;
        const here = (tone === "amber" || tone === "renew") === (place === "top");
        const row = here ? <BarStatus {...barStatus} nowSeconds={nowSeconds} /> : null;
        if (place === "top") return row;
        return (
          <div className={styles.drawerStatus}>
            {row}
            <MuteButton muted={muted} onToggle={toggleMuted} />
          </div>
        );
      }}
    </Ticker>
  );
  const drawerShown = drawerOpen && (fullBar ? drawerTab === "cashier" : drawerTab !== "chat");
  // An upright phone's sheet lies over the felt's Chat and Menu buttons, so its head holds the one that leads to the other.
  const swap =
    !upright || chat.phase !== "on" ? null : chatOpen ? (
      <button type="button" className={styles.drawerSwap} onClick={() => { opener.current = drawerPart("toggle-drawer"); openDrawerAt(menuTab.current); }} aria-label="Table menu" data-testid="drawer-menu">
        <MenuIcon />
      </button>
    ) : (
      <button type="button" className={styles.drawerSwap} onClick={() => { opener.current = drawerPart("open-chat"); openChat(); }} aria-label={chatLabel(unread)} data-hotkeys="off" data-testid="drawer-chat">
        <span className={styles.chatIcon}>
          <ChatIcon size={18} />
          <ChatBadge count={unread} />
        </span>
      </button>
    );
  const barChat = chat.phase === "on" ? { open: chatOpen, unread, onToggle: onToggleChat } : null;
  const roomNotice = halted ? (
    <p className={`${styles.notice} ${styles.noticeWarn}`} role="alert" data-testid="table-halted">
      This table is halted{state?.haltReason ? `: ${state.haltReason}` : ""}. {session.walletMissing ? "" : "You can still leave from your wallet or void a stalled hand. "}{walletLeave}
    </p>
  ) : notice && !noTable ? (
    <p className={styles.notice} role="alert" data-testid="table-notice">
      {notice} {walletLeave}
      {socketShown !== null && notice === socketShown && socket.noticeCode === "NO_PROFILE" ? (
        <Link href={welcomeUrl} className="tp-btn small primary" data-testid="notice-pick-username">
          Pick a username
        </Link>
      ) : null}
      {socketShown !== null && notice === socketShown && socket.noticeCode === "REMOVED" ? (
        <button type="button" className="tp-btn small" onClick={() => setDismissedSeq(socket.noticeSeq)} data-testid="notice-dismiss" aria-label="Close this notice">
          OK
        </button>
      ) : null}
      {socketShown !== null && notice === socketShown && (socket.noticeCode === "NOT_AUTHENTICATED" || socket.noticeCode === "AUTH_FAILED") ? (
        session.decision !== null && session.decision !== "ready" ? (
          noGame ? null : <button type="button" className="tp-btn small primary" onClick={askForKey} data-testid="notice-renew-key">
            {needsRenewal(session.decision) ? "Renew session key" : `Add ${unitName()} to start`}
          </button>
        ) : (
          <button type="button" className="tp-btn small primary" onClick={socket.reconnect} data-testid="notice-reprove">
            Prove session key again
          </button>
        )
      ) : null}
    </p>
  ) : null;
  // On a narrow window the open drawer covers the room, so the room's notice goes into the drawer.
  const noticeInSheet = drawerOpen && !fullBar;
  // One place for the vote's notice: above the table, or in the open drawer where that covers the table. An upright phone's sheet leaves
  // the table in view and starts under the notice, which would otherwise take a low sheet's room and rescale the table as it moved.
  const voteInSheet = noticeInSheet && !upright;
  const voteNotice = <VoteNotice open={noTable ? null : (votes?.open ?? null)} note={noTable ? null : voteNote} me={username} onCast={onCastVote} />;
  const voteSaid = !noTable && (votes?.open != null || voteNote !== null);

  // Over the room on a computer. On a phone it would lie over seats and cards there, so it stands above the room.
  const eventCard = !noTable && state && panelShown ? <EventPanel view={game} rules={state.rules} signIn={panelSignsIn ? signInButton("Sign in to play") : null} compact={portrait} /> : null;

  return (
    <InviteSeats.Provider value={{ free: freeSeats, myTurn, halted, number }}>
      <Ticker everyMs={KEY_CLOCK_TICK_MS}>
        {(nowMs) => (
          <TopBar
            {...barStatus}
            tableId={tableId}
            number={number}
            invite={!noTable && !noGame}
            state={state}
            seated={mySeat !== null}
            resultShowing={result !== null && state?.hand != null && state.hand.handId === result.handId}
            drawerOpen={drawerShown}
            onToggleDrawer={onToggleDrawer}
            nowSeconds={Math.floor(nowMs / 1000)}
            onOpenSettings={openSettings}
            chat={barChat}
            phone={upright}
            onOpenCashier={() => openDrawerAt("cashier")}
            muted={muted}
            onToggleMuted={toggleMuted}
            onLeave={onLeave}
            notes={
              <>
                {upright ? null : howButton(styles.howLink!)}
                <span className={styles.connection} title={connectionText} data-testid="connection-state" data-state={connectState}>
                  {socket.connected ? "Connected" : "Connecting..."}
                </span>
              </>
            }
          />
        )}
      </Ticker>
      <div className={`${styles.main} felt-${settings.felt} ${settings.deck === "2c" ? "deck-2c" : ""} ${settings.motion === "off" ? "mode-off" : ""} motion-${settings.motion} ${voteWaits ? styles.voteWaiting : ""}`} data-testid="table-main" tabIndex={-1}>
        <div className={styles.mainHead}>
          {voteInSheet ? null : voteNotice}
          {stalled && session.provider !== null && isRemoteProvider(session.provider) ? (
            // In the flow of the page, so that it covers no way out of the table. Only the player's press ends the old connection.
            <div className={styles.netStrip} data-testid="reconnect-strip">
              {/* A request that may still be approved keeps its connection: no new one until its lock ends. */}
              {requestOpen ? (
                <span>MetaMask is not answering. Reconnect waits for a request still open there: answer or decline it in MetaMask.</span>
              ) : (
                <>
                  <span>MetaMask is not answering.</span>
                  <button type="button" className="tp-btn small" onClick={() => void reconnect()}>
                    Reconnect MetaMask
                  </button>
                </>
              )}
            </div>
          ) : null}
          {!noTable && state && game.event && !panelShown ? <EventStrip view={game} state={state} username={username} /> : null}
          {portrait ? eventCard : null}
          {/* A replacement's page: a seat still held at the old table keeps its ways out, as old links lead here. */}
          {!noTable && number !== tableId && config && readChain && account ? (
            <ReplacedSeat owner={account} reader={readChain.reader} vault={config.contracts.playerVault} ledger={config.contracts.handLedger} table={number} txs={txs} onChanged={session.refresh} />
          ) : null}
          {stepStrip ? (
            <div className={styles.netStrip} data-testid="network-strip">
              <span>{walletStep.text}</span>
              {walletStep.button}
            </div>
          ) : null}
        </div>
        <div className={styles.roomWrap} data-testid={state ? "table-view" : undefined} data-status={state?.status} onClick={onFeltTap}>
          {noTable ? (
            <NoSuchTable tableId={number} />
          ) : state ? (
            <Ticker everyMs={CLOCK_TICK_MS} active={turnRunning}>
              {(nowMs) => (
                <Stage
                  state={state}
                  mySeat={mySeat}
                  username={username}
                  hole={hole}
                  commitment={commitment}
                  result={feltResult}
                  canSit={canSit}
                  takeSeats={takeSeats}
                  settings={settings}
                  layoutName={flat ? "short" : portrait ? "port" : "land"}
                  nowMs={nowMs}
                  heldSeats={heldForOthers(rawState, username)}
                  bustHeld={bustHeldForOthers(rawState, username)}
                  onSit={setSitSeat}
                  onEmptySeat={mySeat === null && !canSit && !myPendingBuyIn && !topUp.busy && !game.noEntry ? tapEmptySeat : undefined}
                  onBotMenu={votes !== null ? onBotMenu : undefined}
                  onSeatMenu={votes !== null && (rawState?.bots?.max ?? 0) > 0 ? onSeatMenu : undefined}
                  actions={tracker.tags}
                  pendingAction={pendingAction}
                  tracker={tracker}
                  logTracker={spoken}
                  showReceiptChip={!drawerOpen || drawerTab !== "receipt"}
                  onOpenReceipt={openReceipt}
                  sitting={sitting}
                  keyPending={keyPending}
                  leaving={leaving}
                  chat={chatGlance && !chatOpen ? { ...chatGlance, onRead: markRead } : null}
                  speech={speech}
                  onOpenChat={openChat}
                  choice={choiceResult !== null && mySeat !== null && socket.authed && (state.hand == null || state.hand.handId === choiceResult.handId) ? <ShowCards key={choiceResult.handId} result={choiceResult} mySeat={myResultSeat} mode={settings.afterHand} onShow={onShowCards} /> : null}
                />
              )}
            </Ticker>
          ) : (
            <TableLoading />
          )}
          {upright ? <PhoneCorners drawerOpen={drawerShown} onToggleDrawer={onToggleDrawer} chat={barChat} /> : null}
          {noTable ? null : <ConnectionCard phase={phase} seated={mySeat !== null} configError={configError} onRetry={configError !== null ? reloadConfig : socket.reconnect} />}
          {noticeInSheet ? null : roomNotice}
          {portrait ? null : eventCard}
          {!noTable && !noGame && keyDecision !== null && keyDecision !== "ready" ? (
            <SessionKeyPrompt
              decision={keyDecision}
              onRenew={() => {
                if (!chain || !account) return notify("Connect your wallet first.");
                renewAfter.current = Math.max(0, ...txs.txs.map((t) => t.id));
                void renewing.run(() => renewSessionKey(txs, chain, account, notify));
              }}
              waiting={renewing.waiting}
              onItsWay={renewalOnItsWay}
              locked={txs.txs.some((t) => t.open)}
              slow={renewing.slow}
              onOpenCashier={openCashier}
              onDismiss={dismissKeyPrompt}
              claim={claim}
              missing={missing}
              walletEmpty={session.wallet === 0n}
              hidden={cashierOpen}
            />
          ) : null}
          {!stepInBand && !promptInBand && !stepStrip && needsAccountStep ? (
            <div className={`tp-panel-raised ${styles.prompt}`}>
              {!session.me && remembered ? (
                <>
                  <p>Connect your wallet to leave the table or withdraw.</p>
                  {signInButton("Connect your wallet")}
                </>
              ) : !session.me ? (
                <>
                  <p>Sign in with your wallet to take a seat.</p>
                  {signInButton("Sign in with your wallet")}
                  <Link href={`/login?next=${encodeURIComponent(`/table/${tableId}`)}`}>Sign-in page</Link>
                </>
              ) : !session.me.profile ? (
                <p data-testid="needs-profile">
                  Pick a username and country to sit at a table. <Link href={welcomeUrl}>Finish setup</Link>
                </p>
              ) : (
                <>
                  <p>{walletStep.text}</p>
                  {walletStep.button}
                </>
              )}
            </div>
          ) : null}
        </div>
        {state ? (
          <Ticker everyMs={CLOCK_TICK_MS} active={turnRunning}>
            {(nowMs) => <ActionArea state={state} mySeat={mySeat} nowMs={nowMs} hint={hint} prompt={withRecovery(state.recovering, noGameBar ?? claimBar ?? (promptInBand ? stepPrompt : null) ?? profilePrompt ?? (topUp.bar ? <TopUpBar topUp={topUp} /> : null) ?? accountStep ?? depositPrompt ?? noWalletStep)} refusal={local.last?.text ?? socket.notice} refusalSeq={socket.noticeSeq} blocked={blocked} ownHandName={ownHandTitle} onHandRanks={openHandRanks} resultShowing={feltResult !== null && (state.hand == null || state.hand.handId === feltResult.handId)} resultVoided={feltResult?.voided === true} result={feltResult} units={settings.units} explain={settings.explainOptions} onHideTips={hideTips} log={log} watchLog={watchLog} invite={bandInvite} onAct={onAct} />}
          </Ticker>
        ) : (
          <footer className={styles.actionArea} data-testid={accountStep === null ? undefined : "action-band"}>
            {accountStep === null ? null : <div className={styles.actionMain}>{accountStep}</div>}
          </footer>
        )}
        <div className="sr-only" aria-live="polite" data-testid="live-region">
          {state ? announcement(state, mySeat) : ""}
        </div>
        <div className="sr-only" aria-live="polite" data-testid="event-said">
          {game.said}
        </div>
        <div className="sr-only" aria-live="polite" data-testid="event-region">
          {[eventAnnouncements(spoken.fresh), resultText].filter((x) => x !== "").join(" ")}
        </div>
      </div>
      <Drawer
        open={drawerOpen}
        tab={drawerTab}
        onTab={setDrawerTab}
        onClose={closeDrawer}
        notice={noticeInSheet && (roomNotice !== null || (voteInSheet && voteSaid)) ? <>{roomNotice}{voteInSheet ? voteNotice : null}</> : null}
        waiting={voteWaits ? "votes" : undefined}
        sheet={sheet}
        swap={swap}
        status={
          fullBar || (chatOpen && !upright) ? null : upright ? (
            phoneStatus("top")
          ) : (
            <>
              <Ticker everyMs={KEY_CLOCK_TICK_MS}>{(nowMs) => <BarStatus {...barStatus} nowSeconds={Math.floor(nowMs / 1000)} />}</Ticker>
              <MuteButton muted={muted} onToggle={toggleMuted} />
            </>
          )
        }
        panels={{
          cashier:
            config && hasCashier ? (
              <Cashier session={session} txs={txs} config={config} atTable={mySeatView ? parseWeiString(mySeatView.stack) : null} atTableUnknown={remembered && state === null} rules={state?.rules ?? null} claim={noGame ? null : claim} noBuyIn={noGame} tournament={game.tournament} onPickSeat={myPendingBuyIn || tableFull || game.noEntry ? undefined : closeDrawer} />
            ) : walletMissing ? (
              <p className="t-small c-2">
                <NoWalletStep className={styles.pickBar} />
              </p>
            ) : (
              <p className="t-small c-2">{session.me?.profile ?"The cashier opens once your wallet is connected and the table service answers." : "Sign in with your wallet and pick a username to use the cashier."}</p>
            ),
          ...(chat.phase === "on"
            ? {
                chat: (
                  <div className={chatStyles.drawer}>
                    <p className="t-small c-3" data-testid="chat-connected">{[chatRooms === null ? "Every table and the lobby share this chat." : chatRooms.tab === "global" ? "Every table and the lobby share Global." : "Only this table's players write here.", connectedText(chat)].filter(Boolean).join(" ")}</p>
                    <ChatPanel chat={chat} me={username} hidden={hidden} onHide={hide} onShowAll={showAll} returnTo={`/table/${tableId}`} rooms={chatRooms} />
                  </div>
                ),
              }
            : {}),
          receipt: (
            <>
              {result ? (
                <ResultPanel key={result.handId} result={result} mySeat={myResultSeat} onVerify={readChain ? () => verifyDeckOnChain(readChain, result) : null} />
              ) : (
                <p className="t-small c-2">No receipt yet. It shows here when a hand ends.</p>
              )}
              <HandLinks chain={readChain} table={tableId} explorerUrl={config?.explorerUrl ?? null} liveHandId={state?.hand?.handId ?? null} liveKey={`${state?.hand?.stage}:${state?.hand?.actions?.length}:${state?.hand?.board.length}`} resultHandId={result?.handId ?? null} active={drawerOpen && drawerTab === "receipt"} />
              <TxList txs={txs.txs} explorerUrl={config?.explorerUrl ?? null} />
            </>
          ),
          votes: rawState !== null && votes !== null ? <VotesPanel state={rawState} votes={votes} seated={mySeat !== null} me={username} host={isHost} connected={socket.connected} notice={socket.notice} noticeSeq={socket.noticeSeq} note={voteNote} onStart={onStartVote} onHost={onHostAct} onCast={onCastVote} onTakeSeat={closeDrawer} /> : undefined,
          settings: (
            <>
              {upright ? phoneStatus("settings") : null}
              <SettingsPanel settings={settings} onChange={update} wallets={session.wallets} activeRdns={activeRdns} onChooseWallet={session.chooseWallet} autoTopUpOffered={rawState?.holds !== undefined && !game.tournament} />
            </>
          ),
          help: (
            <>
              {upright ? howButton(`${styles.howLink} ${styles.drawerHow}`) : null}
              {walletMissing && (mySeat !== null || state === null) ? (
                // These exits are wallet transactions.
                <NoWalletStep className={styles.pickBar}>Force exit and voiding a stalled hand need your wallet, and there is none in this browser.</NoWalletStep>
              ) : mySeat !== null || (chain !== null && account !== null) ? (
                <LiveExits chain={chain} tableId={tableId} serverSeated={state === null ? null : mySeat !== null} seedTimeout={state?.rules.seedTimeout ?? null} settleTimeout={state?.rules.settleTimeout ?? null} activity={rawState} onLeaveDirect={onLeaveDirect} onVoid={onVoid} onForceExit={onForceExit} />
              ) : null}
              {noGame ? null : <InviteFriend table={tableId} />}
              <HandRanks current={state?.seats.some((s) => s.seat === mySeat && s.inHand) ? ownHandName : null} />
              <TrustFacts />
              <TestnetBanner />
            </>
          ),
        }}
      />
      {menuFor !== null && votes !== null ? <BotMenu key={`${menuFor.seat}:${menuFor.x}:${menuFor.y}`} at={menuFor} votes={votes} seated={mySeat !== null} host={isHost} leaving={rawState?.seats.some((s) => s.seat === menuFor.seat && (s.leaving || s.votedOut === true)) === true} onStart={onMenuPick} onClose={closeBotMenu} /> : null}
      {seatMenuFor !== null && votes !== null && bots !== undefined ? <SeatMenu key={`${seatMenuFor.seat}:${seatMenuFor.x}:${seatMenuFor.y}`} at={seatMenuFor} votes={votes} seated={mySeat !== null} host={isHost} full={bots.wanted >= bots.max} onStart={onMenuPick} onClose={closeBotMenu} /> : null}
      {state && sitSeat !== null && mySeat === null && !topUp.busy && !topUp.popup && !game.noEntry ? (
        game.tournament ? <TournamentBuyIn seat={sitSeat} rules={state.rules} lobby={session.lobby} keyPending={keyPending} onConfirm={onConfirmPanel} onCancel={closeSit} onOpenCashier={sitToCashier} /> : <SitPanel seat={sitSeat} rules={state.rules} lobby={session.lobby} keyPending={keyPending} onConfirm={onConfirmPanel} onCancel={closeSit} onOpenCashier={sitToCashier} {...(claimingSeat ? { title: `Take seat ${sitSeat + 1}`, confirmLabel: "Take this seat" } : {})}>
          {claimingSeat ? <p className="t-small c-2">The bot leaves when this hand ends, and you join the next one.</p> : null}
        </SitPanel>
      ) : null}
      {rawState && topUp.popup ? <TopUpPanel topUp={topUp} rules={rawState.rules} lobby={session.lobby} onOpenCashier={openCashier} /> : null}
    </InviteSeats.Provider>
  );
}
