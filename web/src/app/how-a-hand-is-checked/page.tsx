import type { Metadata } from "next";
import Link from "next/link";
import { InfoPage, type InfoSection } from "../../components/prose/InfoPage";
import { PAGE_DESCRIPTIONS } from "../../lib/site";
import styles from "./HandCheck.module.css";

export const metadata: Metadata = { title: "How a hand is checked", description: PAGE_DESCRIPTIONS.handCheck };

// Each statement was checked against the contracts of the testnet slice (PLAN 3.5, "Limit of the testnet slice").
// Change them together, and never drop a limit while it exists.
const SECTIONS: readonly InfoSection[] = [
  {
    id: "contract-decides",
    title: "What the contract decides",
    body: (
      <ul className={styles.list}>
        <li>
          <strong>Who wins each hand that settles.</strong> It ranks the hands from the revealed seed and pays the pot.
        </li>
        <li>
          <strong>Where your chips are.</strong> It holds each table stack and each lobby balance under the player&apos;s address.
        </li>
      </ul>
    ),
  },
  {
    id: "operator-can",
    title: "What the operator can do in this version",
    body: (
      <ul className={styles.list}>
        <li className={styles.first}>See the cards during a hand, because it knows the seed that fixes the deck.</li>
        <li className={styles.first}>
          Stop or stall a hand before it settles, so it could drop a hand it does not like. A hand cannot be voided while a betting turn is open: each
          open turn must first be timed out, which checks or folds that player. After the waiting time the hand can be voided and the chips in it go
          back. It can also post a wrong card; the contract then voids the hand at settlement and every chip in it goes back, but the players have bet
          on cards that were not from the deck.
        </li>
        <li>
          <strong>Choose the deck in a hand where it controls a seat.</strong> It can pick that seat&apos;s seed after seeing the others. You cannot
          tell from the chain which seats are the operator&apos;s: the BOT label is set by the server. A seat it controls plays knowing every card.
        </li>
        <li>
          <strong>Serve this page.</strong> The page creates your seed and holds your session key. That key can move chips from your lobby balance to
          a table and sign your actions there, so a dishonest page could buy in and play your chips away, or make your seed predictable and so choose
          the deck. The key cannot withdraw to another wallet. It can also ask your wallet to sign any transaction, so read each wallet prompt.
        </li>
        <li>
          <strong>Delay your action</strong> until the turn timer folds you (or checks, if that is free).
        </li>
        <li>
          <strong>Pause</strong> deposits, new buy-ins and new hands.
        </li>
        <li>
          <strong>Block a flagged wallet</strong> from depositing or buying in.
        </li>
        <li>
          <strong>Remove a seat</strong> between hands. The stack goes to that player&apos;s lobby balance.
        </li>
        <li>
          <strong>Change the blinds</strong> within limits, with or without the players&apos; vote.
        </li>
        <li>
          <strong>Run house bots,</strong> which are labeled BOT.
        </li>
      </ul>
    ),
  },
  {
    id: "operator-cannot",
    title: "What the operator cannot do",
    body: (
      <>
        <ul className={styles.list}>
          <li>
            <strong>Name a winner or write a payout.</strong> There is no payout list; the contract ranks the hands.
          </li>
          <li>
            <strong>Choose the cards of a hand in which it controls no seat,</strong> as long as the page it serves creates your seed honestly. You
            cannot verify either from the chain today. It commits to its seed before the players&apos; seeds are known. It can still abandon the hand.
          </li>
          <li>
            <strong>Block you from leaving or withdrawing.</strong> A pause or a flag never does. A leave asked for during a hand takes effect after
            that hand. Until then anyone, the operator included, can time out your turns at once, without waiting for the turn timer, which checks or
            folds for you, and chips already bet stay in the pot.
          </li>
          <li>
            <strong>Send a withdrawal elsewhere.</strong> It goes only to your own wallet. That does not keep your chips safe from a dishonest page,
            which can play them away at a table.
          </li>
        </ul>
        <p>
          If the table server stops, anyone can time out each open turn (that player checks or folds) and, after a waiting time, void the hand. Chips
          return only once the hand is voided.
        </p>
      </>
    ),
  },
  {
    id: "check-a-hand",
    title: "Check a hand yourself",
    body: (
      <>
        <ol className={styles.list}>
          <li>
            Find the hand in <Link href="/account/hands">My hands</Link>.
          </li>
          <li>Open its settle transaction with View on explorer. It is where the server reveals its seed to the contract.</li>
          <li>
            While it is the last hand, open Receipt at the table and press Verify deck. Your browser rebuilds the deck from the revealed seeds and
            compares it with the cards shown.
          </li>
          <li>
            Verify deck checks the board and the cards that were shown against the revealed seeds. It does not check the betting, the payout or how the
            seeds were chosen. The betting and the payout can be read from the hand&apos;s transactions on the chain explorer.
          </li>
        </ol>
        <p>A hand that was voided does not appear in My hands. Its transactions are still on the chain.</p>
      </>
    ),
  },
];

export default function HandCheckPage() {
  return (
    <InfoPage
      title="How a hand is checked"
      lead="What the contract decides, what the operator can and cannot do, and how to check a hand yourself."
      notice={{ first: "The contracts are not audited.", rest: "This page describes the version that runs on the test network." }}
      sections={SECTIONS}
    />
  );
}
