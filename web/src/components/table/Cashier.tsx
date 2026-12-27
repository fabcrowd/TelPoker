"use client";

import { ADIRI_FAUCET_URL, parseWeiString, tournamentStartStack, type TableRulesView, type TableServiceConfig } from "@telcoinpoker/shared";
import Link from "next/link";
import { useEffect, useState } from "react";
import { privateKeyToAccount } from "viem/accounts";
import { parseAmount, parseAmountMessage } from "../../lib/parseTel";
import { exactLabel, exactText, balanceText, rateText, shortAddress, unitText, toDecimal, withWalletNote } from "../../lib/table/amounts";
import { showsChips, unitName } from "../../lib/unit";
import { authorizeCall, depositAndAuthorizeCall, depositCall, withdrawCall, type CallData } from "../../lib/table/chain";
import { parseEarlierVaults } from "../../lib/table/earlierVaults";
import { feeText } from "../../lib/table/fee";
import { missingFor, suggestedDeposit } from "../../lib/table/funds";
import { claimOnItsWay, claimOpen } from "../../lib/onboarding/useFaucet";
import { Fold } from "../Fold";
import { EarlierVaults } from "./EarlierVaults";
import { TableClaim, type TableClaimState } from "./TableClaim";
import { renewSessionKey, requestBusy, withCandidateKey } from "../../lib/table/renewKey";
import { needsRenewal, SESSION_KEY_TTL_SECONDS } from "../../lib/table/sessionKey";
import { isMoneyIn, type TxRecord } from "../../lib/table/tx";
import { useEndedWithdrawals } from "../../lib/table/useEndedWithdrawals";
import type { TxList } from "../../lib/table/useTxList";
import type { WalletSession } from "../../lib/table/useWalletSession";
import { WALLET_SILENT_TEXT } from "../../lib/walletWait";
import styles from "./Table.module.css";

const expiryFromNow = (): bigint => BigInt(Math.floor(Date.now() / 1000) + SESSION_KEY_TTL_SECONDS);

export interface CashierProps {
  session: WalletSession;
  txs: TxList;
  config: TableServiceConfig;
  /** The player's stack at this table, from the public state; null when not seated. */
  atTable: bigint | null;
  /** The table service has said nothing about seats, so there may be a stack this page cannot show. */
  atTableUnknown?: boolean;
  /** The table's rules, once the table state has arrived; the Add TEL field starts from them. */
  rules?: TableRulesView | null;
  claim?: TableClaimState | null;
  /** Leads back to the empty seats, once the lobby balance covers a buy-in. */
  onPickSeat?: () => void;
  /** A tournament's table: everybody pays the same one amount. */
  tournament?: boolean;
  /** Nobody can sit at this table now: nothing is said of a buy-in, and no key is renewed for one. */
  noBuyIn?: boolean;
}

interface WithdrawalInFlight {
  wei: bigint;
  since: number;
  /** The call it was sent with, which finds its own record in the transaction list. */
  call: CallData;
  /** The lobby balance that shows it has left, or null when the balance was not known at the click. */
  leftAt: bigint | null;
  /** The page stopped waiting for its receipt. */
  unwatched?: boolean;
  /** Another account's withdrawal locks nothing here. */
  account: string | null;
}

/** A withdrawal that guards its amount: one sent from here, or one known only from its record (after a reload). */
interface PendingWithdrawal {
  wei: bigint;
  since: number;
  hash: string | null;
}

const hasLeft = (w: WithdrawalInFlight, lobby: bigint): boolean => w.leftAt !== null && lobby <= w.leftAt;

const EARLIER_VAULTS =parseEarlierVaults(process.env.NEXT_PUBLIC_EARLIER_VAULTS);

export function Cashier({ session, txs, config, atTable, atTableUnknown = false, rules = null, claim = null, onPickSeat, tournament = false, noBuyIn = false }: CashierProps) {
  const [addText, setAddText] = useState("");
  const [touched, setTouched] = useState(false);
  const minBuyIn = rules && !noBuyIn ? (tournament ? tournamentStartStack(parseWeiString(rules.minBuyIn)) : parseWeiString(rules.minBuyIn)) : null;
  const maxBuyIn = rules && !noBuyIn ? (tournament ? minBuyIn : parseWeiString(rules.maxBuyIn)) : null;
  // Until the player types, the field holds an amount that suits the table and that the wallet can really send.
  const suggested = maxBuyIn === null ? null : suggestedDeposit(maxBuyIn, session.wallet);
  useEffect(() => {
    if (!touched && suggested !== null) setAddText(suggested > 0n ? toDecimal(suggested) : "");
  }, [touched, suggested]);
  const missing = minBuyIn === null || atTable !== null ? 0n : (missingFor(minBuyIn, session) ?? 0n);
  const canClaim = claim !== null && claimOpen(claim);
  const claimSent = claim !== null && claimOnItsWay(claim);
  const [withdrawText, setWithdrawText] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Which button started the transaction in flight: it shows what is happening and every other cashier button but Withdraw stays off until it ends.
  const [busyState, setBusy] = useState<{ key: "add" | "renew"; since: number; afterId: number; account: string | null } | null>(null);
  // The last deposit the chain confirmed, until the next one starts.
  const [added, setAdded] = useState<bigint | null>(null);
  // Withdraw is money out, so nothing turns it off. Its own list only stops the same withdrawal from being sent twice.
  const [withdrawals, setWithdrawals] = useState<WithdrawalInFlight[]>([]);
  // A request whose wallet prompt never answers stops counting as busy after the key request timeout (same rule as the key guard).
  // A deposit or key request with a hash has no such limit, also one restored after a reload: a second press would send it twice.
  // The lock ends with the tracking, after 20 minutes or once the chain shows the transaction was replaced: no receipt will come then.
  // So does one that the MetaMask app may still be holding, hash or none.
  const onItsWay = txs.txs.find((t) => isMoneyIn(t.label) && t.status === "sent" && (t.open === true || (t.hash !== null && !t.unwatched)));
  // Another account's request says nothing about this one's buttons.
  const asked = busyState !== null && busyState.account === session.account && requestBusy(busyState.since, Date.now()) ? busyState.key : null;
  const busy = asked ?? (onItsWay === undefined ? null : onItsWay.label === "Renew session key" ? "renew" : "add");
  // A withdrawal with a transaction hash has no such limit: a block can take minutes, so it stays pending until the chain answers.
  const own = withdrawals.filter((w) => w.account === session.account);
  // A record finds its live entry by the call once, to learn the hash; everything after goes by the hash.
  const live = own.map((w) => ({ ...w, hash: txs.txs.find((t) => t.call === w.call)?.hash ?? null }));
  // Records from before a reload (only they carry `sentAt`): the chain's answer or the end of the watch releases them.
  const restored = txs.txs.flatMap((t): PendingWithdrawal[] =>
    t.label === "Withdraw" && t.status === "sent" && !t.unwatched && t.hash !== null && t.amount !== undefined && t.sentAt !== undefined
      ? [{ wei: t.amount, since: t.sentAt, hash: t.hash }]
      : [],
  );
  const pendingWithdrawals: PendingWithdrawal[] = [...live.filter((w) => w.hash !== null || requestBusy(w.since, Date.now())), ...restored];
  const typedWithdrawal = parseAmount(withdrawText);
  const samePending = typedWithdrawal.ok ? pendingWithdrawals.find((w) => w.wei === typedWithdrawal.wei) : undefined;
  const withdrawPending = samePending !== undefined;
  const othersOff = busy !== null || pendingWithdrawals.some((w) => requestBusy(w.since, Date.now()));
  // The chain shows a withdrawal in the lobby balance too, also when its receipt was never read.
  const lobbyNow = session.lobby;
  useEffect(() => {
    const gone = (w: WithdrawalInFlight): boolean => w.account === session.account && hasLeft(w, lobbyNow!);
    if (lobbyNow !== null) setWithdrawals((list) => (list.some(gone) ? list.filter((w) => !gone(w)) : list));
  }, [lobbyNow]);
  const sentWithdrawals = live.flatMap((w) => (w.hash === null ? [] : [{ call: w.call, hash: w.hash, unwatched: w.unwatched === true }]));
  useEndedWithdrawals(session.chain, sentWithdrawals,(call) => setWithdrawals((list) => list.filter((w) => w.call !== call)));
  const stepText = (isMine: (tx: TxRecord) => boolean): string => {
    const tx = txs.txs.find(isMine);
    return tx?.status === "sent" && tx.hash !== null ? "Waiting for the chain" : "Confirm in your wallet";
  };
  const label = (key: "add" | "renew", idle: string): string => (busy !== key ? idle : stepText((t) => (onItsWay === undefined ? t.label !== "Withdraw" : t === onItsWay)));
  async function tracked(key: "add" | "renew", run: () => Promise<unknown>): Promise<void> {
    if (othersOff) return;
    const since = Date.now();
    setBusy({ key, since, afterId: Math.max(0, ...txs.txs.map((t) => t.id)), account: session.account });
    try {
      await run();
    } finally {
      setBusy((current) => (current !== null && current.since === since ? null : current));
    }
  }
  const { chain, account, decision } = session;
  const testnet = session.networkName.toLowerCase().includes("adiri");

  function amountOf(text: string): bigint | null {
    const parsed = parseAmount(text);
    if (!parsed.ok) {
      setError(parseAmountMessage(parsed.reason));
      return null;
    }
    if (parsed.wei === 0n) {
      setError("The amount must be above zero.");
      return null;
    }
    setError(null);
    return parsed.wei;
  }

  async function add(): Promise<void> {
    const wei = amountOf(addText);
    if (wei === null || !chain || !account) return;
    // Said here in plain words, because the wallet would only refuse with its own error.
    if (session.wallet !== null && wei >= session.wallet) {
      setError(`Your wallet holds ${exactLabel(session.wallet)}, and the network fee comes out of it too. ${canClaim ? `Get your free ${unitName()} above, or add less.` : "Add less."}`);
      void session.refresh();
      return;
    }
    setAdded(null);
    let included: boolean;
    if (decision === "first-time") {
      included = await withCandidateKey(chain, account, (candidate) => txs.runOutcome(`Add ${unitName()} and authorize session key`, depositAndAuthorizeCall(chain, candidate, expiryFromNow(), wei)));
    } else {
      included = await txs.run(`Add ${unitName()}`, depositCall(chain, wei));
    }
    if (included) setAdded(wei);
  }

  async function renew(): Promise<void> {
    if (!chain || !account) return;
    await renewSessionKey(txs, chain, account);
  }

  async function withdraw(): Promise<void> {
    const wei = amountOf(withdrawText);
    if (wei === null || !chain || withdrawPending) return;
    // Withdrawals already pending leave the lobby balance first (the wallet's nonce order), so their drop does not count for this one.
    const ahead = pendingWithdrawals.reduce((sum, w) => sum + w.wei, 0n);
    const entry: WithdrawalInFlight = { wei, since: Date.now(), call: withdrawCall(chain, wei), leftAt: lobbyNow === null ? null : lobbyNow - ahead - wei, account: session.account };
    setWithdrawals((list) => [...list, entry]);
    // Unknown means no receipt yet, or a wallet error that may have come after the broadcast: the withdrawal stays pending.
    // One with a hash then ends by what the chain shows (useEndedWithdrawals), one without a hash by the prompt timeout.
    const outcome = await txs.runOutcome("Withdraw", entry.call, wei);
    setWithdrawals((list) => (outcome !== "unknown" ? list.filter((w) => w !== entry) : list.map((w) => (w === entry ? { ...w, unwatched: true } : w))));
  }

  const show = (v: bigint | null): string => (v === null ? "..." : balanceText(v));
  const exact = (v: bigint | null): string | undefined => (v === null ? undefined : exactLabel(v));
  // The wallet will name the typed amount in TEL, so beside chips that figure is shown before it is asked.
  const walletLine = (text: string, testId: string) => {
    const typed = parseAmount(text);
    return showsChips() && typed.ok && typed.wei > 0n ? (
      <span className="t-small c-2" data-testid={testId}>
        {withWalletNote(typed.wei)}
      </span>
    ) : null;
  };
  const rate = rateText();
  const firstTime = decision === "first-time";
  // While the player has too little for this table, the claim or what is missing comes first.
  const depositNext = firstTime && missing === 0n && !noBuyIn;
  // After a deposit with an ended key the renewal is the next step, so its button stands beside the confirmation.
  const renewNext = added !== null && atTable === null;
  const renewButton =
    decision !== null && needsRenewal(decision) && !noBuyIn ? (
      <button type="button" className="tp-btn primary" onClick={() => void tracked("renew", renew)} disabled={othersOff} aria-busy={busy === "renew"} data-testid="renew-session-key">
        {label("renew", "Renew session key")}
      </button>
    ) : null;
  // The newest deposit or key request, so its refusal or failure shows beside the buttons and not only under the Receipt tab.
  // While one is under way, only its own record counts: the last one's message says nothing about it.
  const newerThan = busy !== null && busyState !== null ? busyState.afterId : 0;
  const lastMoneyIn = txs.txs.find((t) => t.id > newerThan && isMoneyIn(t.label));
  // The chain shows the key, so a wallet that never confirmed sending it no longer matters.
  const landed = lastMoneyIn?.status === "sent" && decision === "ready" && lastMoneyIn.label.endsWith("session key");
  const canPickSeat = onPickSeat !== undefined && busy === null && decision === "ready" && atTable === null && !atTableUnknown && minBuyIn !== null && lobbyNow !== null && lobbyNow >= minBuyIn;
  return (
    <section className={`tp-panel ${styles.section}`} data-testid="cashier" aria-label="Cashier">
      <h2 className="t-h3">Cashier</h2>
      {claim !== null ? <TableClaim claim={claim} short={missing > 0n} testId="cashier-claim" /> : null}
      {missing > 0n && !canClaim && !claimSent ? (
        <p className="t-small c-amber" role="status" data-testid="cashier-missing">
          You need {exactLabel(missing)} more for this table. <Link href="/#tables">See the other tables</Link>
        </p>
      ) : null}
      <dl className={styles.balances}>
        <div>
          <dt className="t-micro">Wallet</dt>
          <dd>
            <strong className="t-num" data-testid="wallet-balance" title={exact(session.wallet)}>{show(session.wallet)}</strong> {unitName()}
          </dd>
        </div>
        <div>
          <dt className="t-micro">Lobby balance</dt>
          <dd>
            <strong className="t-num" data-testid="lobby-balance" title={exact(session.lobby)}>{show(session.lobby)}</strong> {unitName()}
          </dd>
        </div>
        <div>
          <dt className="t-micro">At this table</dt>
          <dd>
            <strong className="t-num" data-testid="at-table-balance">{atTable !== null ? unitText(atTable) : atTableUnknown ? "..." : "0"}</strong> {unitName()}
          </dd>
          {feeText(rules) ? (
            <dd className="t-small c-3" data-testid="hand-fee-drawer">
              {feeText(rules)}.
            </dd>
          ) : null}
        </div>
      </dl>
      {chain && account && EARLIER_VAULTS.length > 0 ? <EarlierVaults owner={account} reader={chain.reader} vaults={EARLIER_VAULTS} txs={txs} /> : null}
      {rate ? <p className="t-small c-2">{rate}</p> : null}
      <div className="tp-field" data-testid="add-tel-field">
        {depositNext ? (
          <p className="t-small" data-testid="first-deposit-steps">
            To take a seat: press Add {unitName()}, confirm in your wallet, then pick an empty seat.
          </p>
        ) : null}
        <label htmlFor="add-amount">Add {unitName()} (wallet to lobby balance)</label>
        <div className={styles.inline}>
          <input id="add-amount" className="tp-input t-num" inputMode="decimal" value={addText} onChange={(e) => { setTouched(true); setAddText(e.target.value); }} data-testid="add-tel-amount" />
          <button type="button" className={`tp-btn ${depositNext ? "primary" : "chain"}`} onClick={() => void tracked("add", add)} disabled={othersOff} aria-busy={busy === "add"} data-testid="add-tel-button">
            {label("add", `Add ${unitName()}`)}
          </button>
        </div>
        {added !== null ? (
          <p className="t-small c-mint" role="status" data-testid="add-confirmed">
            {exactLabel(added)} added to your lobby balance.
          </p>
        ) : null}
        {renewNext && renewButton !== null ? (
          <div className={styles.inline} data-testid="cashier-renew-next">
            <span className="t-small">Renew your session key to sit.</span>
            {renewButton}
          </div>
        ) : null}
        {canPickSeat ? (
          <div className={styles.inline} data-testid="cashier-pick-seat">
            <span className="t-small">Your lobby balance covers a buy-in.</span>
            <button type="button" className="tp-btn primary" onClick={onPickSeat} data-testid="pick-seat-button">
              Pick a seat
            </button>
          </div>
        ) : null}
        {busy === "add" && lastMoneyIn?.hash == null ? (
          <span className="t-small c-2" role="status" data-testid="add-wallet-wait">
            {WALLET_SILENT_TEXT}
          </span>
        ) : null}
        {lastMoneyIn?.message && !landed ? (
          <p className={`t-small ${lastMoneyIn.status === "failed" ? "c-coral" : "c-amber"}`} role="alert" data-testid="add-tx-message">
            {lastMoneyIn.label}: {lastMoneyIn.message}
          </p>
        ) : null}
        {session.error ? (
          <p className="t-small c-amber" data-testid="cashier-wallet-error">
            {session.error}
          </p>
        ) : null}
        {walletLine(addText, "add-wallet-note")}
        {minBuyIn !== null && maxBuyIn !== null ? (
          <span className="t-small c-2" data-testid="buy-in-range">
            This table's buy-in is {exactText(minBuyIn)} {tournament ? `${unitName()}, the same for everyone` : `to ${exactText(maxBuyIn)} ${unitName()}`}.
          </span>
        ) : null}
        <span className="t-small c-3">
          {firstTime ? "The first deposit also registers your session key in the same transaction. " : ""}
          This room uses TEL on {session.networkName} only.
          {testnet && (claim === null || (!canClaim && missing === 0n)) ? <> Out of test TEL? A separate site sends more.</> : null}
        </span>
        {testnet && (claim === null || (!canClaim && missing === 0n)) ? (
          <a className="tp-btn" href={ADIRI_FAUCET_URL} target="_blank" rel="noreferrer" data-testid="adiri-faucet-button">
            Adiri faucet
          </a>
        ) : null}
      </div>
      <div className="tp-field">
        <label htmlFor="withdraw-amount">Withdraw (lobby balance to your wallet)</label>
        <div className={styles.inline}>
          <input id="withdraw-amount" className="tp-input t-num" inputMode="decimal" value={withdrawText} onChange={(e) => setWithdrawText(e.target.value)} data-testid="withdraw-amount" />
          <button type="button" className="tp-btn" onClick={() => void withdraw()} aria-busy={withdrawPending} data-testid="withdraw-button">
            {samePending ? stepText((t) => samePending.hash !== null && t.hash === samePending.hash) : "Withdraw"}
          </button>
        </div>
        {walletLine(withdrawText, "withdraw-wallet-note")}
        {pendingWithdrawals.length > 0 ? (
          <span className="t-small c-2" role="status" data-testid="withdraw-pending">
            Pending: {pendingWithdrawals.map((w) => withWalletNote(w.wei)).join(", ")} to your wallet. The same amount is not sent twice while it is pending.
          </span>
        ) : null}
      </div>
      {renewNext ? null : renewButton}
      {error ? (
        <p className="c-coral t-small" role="alert" data-testid="cashier-error">
          {error}
        </p>
      ) : null}
      <Fold summary="How the cashier works">
        <p className="t-small c-2">
          <strong>Wallet:</strong> In your own wallet{account ? `, ${shortAddress(account)}` : ""}. Only you move it.
        </p>
        <p className="t-small c-2">
          <strong>Lobby balance:</strong> You can withdraw it any time.
        </p>
        <p className="t-small c-2">
          <strong>At this table:</strong> Your stack in the table contract. It returns to your lobby balance when you leave.
        </p>
        <p className="t-small c-2">Withdrawals go only to the wallet that owns this balance. Nothing here can block one.</p>
        <p className="t-small c-2" data-testid="session-key-note">
          Your session key lets you play without a wallet pop-up on every action. It can sign your table actions and move TEL from your lobby balance to a table
          and back. It cannot withdraw and cannot send TEL anywhere else.
          {decision === "ready" ? " It is active." : ""}
        </p>
        <p className="t-small">
          {/* A new tab: a seated player who is away from the table page for 60 seconds loses the seat. */}
          <Link href="/about" className={styles.foldLink} target="_blank" rel="noopener noreferrer">
            How it works
          </Link>
        </p>
      </Fold>
    </section>
  );
}
