"use client";

import { ADIRI_FAUCET_URL, metaMaskDeepLink, type LobbyTableView, type MyAccount } from "@telcoinpoker/shared";
import Link from "next/link";
import type { ReactNode } from "react";
import { diagnose, type Diagnosis } from "../../lib/onboarding/diagnose";
import { networkApplies } from "../../lib/onboarding/steps";
import { tableNumber } from "../../lib/tableNumbers";
import { WALLET_SILENT_TEXT } from "../../lib/walletWait";
import { amountLabel, shortAddress } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import { useConnectsHere } from "../../lib/useWalletHandoff";
import { LoginButton } from "../LoginButton";
import { ClaimTel } from "../onboarding/ClaimTel";
import steps from "../onboarding/GetStarted.module.css";
import { useSharedOnboarding, type SharedOnboarding } from "../onboarding/OnboardingScope";
import styles from "./Faq.module.css";

export interface SetupCheckProps {
  chainId: number | null;
  me: MyAccount | null;
  tables: readonly LobbyTableView[];
}

/** Reads the visitor's own setup, says the first thing that is missing and holds the button that puts it right. The wallet still asks before anything happens. */
export function SetupCheck(props: SetupCheckProps) {
  const shared = useSharedOnboarding();
  if (shared === null) return null;
  const found = diagnose(shared.onboarding, props.me, props.tables);
  return (
    <section id="setup" className={styles.check} aria-labelledby="setup-check-title" data-testid="setup-check" data-found={found.kind}>
      <h2 id="setup-check-title" className={styles.groupTitle}>
        Your setup
      </h2>
      <Facts {...shared} me={props.me} checking={found.kind === "checking"} />
      <Fix {...props} {...shared} found={found} />
    </section>
  );
}

function Facts({ onboarding, me, checking }: SharedOnboarding & { me: MyAccount | null; checking: boolean }) {
  const { wallet, network, balances } = onboarding;
  const amount = (wei: bigint | undefined): string => (wei === undefined ? (me === null ? "Sign in to see it" : checking ? "Checking…" : "Not known") : amountLabel(wei));
  const noWallet = (): string => (me !== null ? shortAddress(me.address) : wallet.kind === "none" && wallet.app ? "MetaMask app, not connected" : "None in this browser");
  const networkRow: [string, string] = ["Network", network === "on" ? "Adiri" : wallet.kind !== "found" ? "Needs a wallet" : checking ? "Checking…" : network === "unknown" ? "Not known" : "Not on Adiri"];
  const rows: readonly [string, string][] = [
    ["Wallet", wallet.kind === "found" ? (wallet.name ?? (wallet.app ? "MetaMask app" : "Found")) : wallet.kind === "none" ? noWallet() : "Checking…"],
    // The steps leave the network out on the same rule.
    ...(networkApplies(wallet, me !== null) ? [networkRow] : []),
    ["Account", me === null ? "Not signed in" : (me.profile?.username ?? shortAddress(me.address))],
    ["In your wallet", amount(balances?.wallet)],
    ["Lobby balance", amount(balances?.lobby)],
  ];
  return (
    <dl className={styles.facts}>
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Fix({ found, onboarding, network, me, chainId, tables }: SetupCheckProps & SharedOnboarding & { found: Diagnosis }) {
  const connectsHere = useConnectsHere(chainId);
  const say = (words: string, action: ReactNode = null) => (
    <>
      <p role="status" className={styles.finding}>
        {words}
      </p>
      {action === null ? null : <div className={steps.actions}>{action}</div>}
    </>
  );
  switch (found.kind) {
    case "checking":
      return say("Checking your wallet and balances…");
    case "wallet":
      if (connectsHere) {
        return say(
          "Sign in with MetaMask from this browser: the app opens, you approve, and you come back.",
          <>
            <LoginButton chainId={chainId} />
            <a className="btn btn-secondary" href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">
              Get MetaMask
            </a>
          </>,
        );
      }
      return say(
        "This browser has no wallet. Install one, then reload this page.",
        <>
          <a className="btn" href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">
            Get MetaMask
          </a>
          {/* "wallet" is only found in the browser, so the page address is there to read. */}
          <a className={`btn btn-secondary ${steps.phoneOnly}`} href={metaMaskDeepLink(window.location.href)}>
            Open this site in MetaMask
          </a>
        </>,
      );
    case "network":
      return say(
        onboarding.networkError ?? (onboarding.network === "unknown" ? "Your wallet does not say which network it is on." : "Your wallet is not on the Adiri network."),
        <>
          <button type="button" className="btn" onClick={() => void onboarding.addNetwork()} disabled={onboarding.networkWaiting}>
            {onboarding.networkWaiting ? "Waiting for your wallet…" : "Switch to Adiri"}
          </button>
          {onboarding.networkSilent ? <p role="status">{WALLET_SILENT_TEXT}</p> : null}
        </>,
      );
    case "signIn":
      return say("Your wallet is ready. Sign in to see your balance: one signature, no gas.", <LoginButton chainId={chainId} />);
    case "otherAccount":
      return say(
        `Your wallet is on ${shortAddress(onboarding.walletAccount ?? "")}, but you signed in with ${shortAddress(me?.address ?? "")}. Switch the account in your wallet, or sign in with this one.`,
        <LoginButton chainId={chainId} signedIn />,
      );
    case "username":
      return say(
        "You need a username before you can take a seat.",
        <Link href="/welcome" className="btn">
          Choose a username
        </Link>,
      );
    case "noTables":
      return say("Your wallet and sign-in are fine. No table is open right now.");
    case "noSeat":
      return say("Your setup is fine, but every table is full. A seat shows up in the table list when a player leaves.");
    case "unreadable":
      return say("Your balances cannot be read from the chain right now. This check tries again by itself.");
    case "getTel":
      return (
        <>
          {say(onboarding.claiming.sent ? "Your claim was sent. This check reads your balance again by itself." : `You do not have enough ${unitName()} for the smallest open buy-in and a little for gas.`)}
          {onboarding.faucet?.claim && !onboarding.claiming.sent ? (
            <>
              <p>This account has used its one claim from this site. Telcoin&apos;s public Adiri faucet, a separate site, can send you more test TEL.</p>
              <div className={steps.actions}>
                <a className="btn" href={ADIRI_FAUCET_URL} target="_blank" rel="noopener noreferrer">
                  Open the public Adiri faucet
                </a>
              </div>
            </>
          ) : (
            <ClaimTel {...onboarding.claiming} stuck={onboarding.states.tel === "attention"} signedIn={me !== null} network={network} />
          )}
        </>
      );
    case "deposit":
      return say(
        `You have enough ${unitName()}, but too few are in your lobby balance. Add them in the cashier of a table.`,
        <Link href={`/table/${found.tableId}`} className="btn">
          Add {unitName()} at table {tableNumber(found.tableId, tables)}
        </Link>,
      );
    case "seated":
      return say(
        found.held ? "A seat is held for you." : "You are seated.",
        <Link href={`/table/${found.tableId}`} className="btn">
          Go to your seat
        </Link>,
      );
    case "ready":
      return say(
        found.botSeat ? "Everything is ready. Every seat is taken, but you can take a bot's seat." : "Everything is ready. Pick a free seat and choose your buy-in.",
        <Link href={`/table/${found.tableId}`} className="btn">
          Go to table {tableNumber(found.tableId, tables)}
        </Link>,
      );
  }
}
