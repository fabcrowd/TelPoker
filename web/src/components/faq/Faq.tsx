import { ADIRI_FAUCET_URL } from "@telcoinpoker/shared";
import Link from "next/link";
import type { ReactNode } from "react";
import { PROJECT_URL } from "../../lib/site";
import { onboardingNetwork } from "../onboarding/OnboardingScope";
import { HandRanks } from "../table/HandRanks";
import styles from "./Faq.module.css";
import { SetupCheck, type SetupCheckProps } from "./SetupCheck";

interface Question {
  q: string;
  a: ReactNode;
}

const Key = ({ children }: { children: string }) => <kbd className={styles.key}>{children}</kbd>;

// Each answer states what PLAN 3.12, the lobby and the table page do, with their own button names; change them together.
// It names no amounts, because the claim, the buy-ins and the fees are settings of the server and its tables.
const GROUPS: readonly { title: string; questions: readonly Question[] }[] = [
  {
    title: "Getting chips",
    questions: [
      {
        q: "How do I get chips to play?",
        a: (
          <>
            <ol>
              <li>
                Look at <a href="#setup-check-title">Your setup</a> above. It checks your wallet, network, sign-in and balances, and has the button for the next step, up to choosing a username.
              </li>
              <li>Press the claim button when it appears. This site sends the chips to your wallet, so you need no TEL of your own and no faucet. Each account can claim once, and each network a few times a day.</li>
              <li>Open a table, then the Cashier, and press Add chips. That moves them from your wallet to your lobby balance.</li>
              <li>Press Sit here at a free seat and choose your buy-in.</li>
            </ol>
          </>
        ),
      },
      {
        q: "Do I need a faucet?",
        a: (
          <p>
            No. This site holds test TEL and sends some to your wallet when you press the claim button. Telcoin&apos;s{" "}
            <a href={ADIRI_FAUCET_URL} target="_blank" rel="noopener noreferrer">
              public Adiri faucet
            </a>{" "}
            is a separate site. It is a second source of test TEL if you have used your claim here and run out of chips, or if the claims here are used up for the day.
          </p>
        ),
      },
      {
        q: "Are chips worth anything?",
        a: <p>No. Chips are how this site shows test TEL: 10,000,000 chips = 1 test TEL. Your wallet shows the same amount in TEL. You cannot buy chips here or cash them out for money.</p>,
      },
      {
        q: "Which wallet do I need, and can I play on a phone?",
        a: (
          <p>
            Any browser wallet that can add the Adiri network, such as{" "}
            <a href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">
              MetaMask
            </a>
            . On a phone, open this site in the browser inside your wallet app. Without a wallet, the sign-in buttons open this site in the MetaMask app, where you approve the sign-in.
          </p>
        ),
      },
      {
        q: "What are my wallet, lobby balance and stack?",
        a: (
          <ul>
            <li>
              <strong>Wallet:</strong> chips only you can move.
            </li>
            <li>
              <strong>Lobby balance:</strong> chips a contract holds for you, ready for a buy-in at any table.
            </li>
            <li>
              <strong>At this table:</strong> your stack. It goes back to your lobby balance when you leave.
            </li>
          </ul>
        ),
      },
      {
        q: "Can I add chips while I am seated?",
        a: <p>Not while you still have chips: this test version takes a buy-in only into an empty seat. When you run out, your seat is held for 60 seconds and the table asks whether to top up from your lobby balance. With <strong>Auto top up</strong> switched on in <strong>Table settings</strong>, it tops up without asking when your lobby balance covers it. To play a bigger stack before that, leave the table and sit down again with a larger buy-in, up to the table&apos;s maximum.</p>,
      },
      {
        q: "What does a hand cost?",
        a: <p>Each hand you are dealt into costs a small fee in chips, which repays the gas. The table also takes a rake, a capped share of the pot, from hands that reach the flop. The table page and the Cashier show the fee.</p>,
      },
    ],
  },
  {
    title: "Finding your way around",
    questions: [
      {
        q: "How do I pick a table?",
        a: <p>The <a href="#tables">table list</a> shows the blinds, the buy-in range and the free seats. Press Sit to open a table. You can watch without taking a seat. Some tables have bots that join when you sit.</p>,
      },
      {
        q: "How do I play with a friend?",
        a: <p>Open the table you want, then open the drawer with the Cashier button at the top, or the menu button on a small screen. In the Help tab, press Invite a friend. It shares or copies the link to that table. Your friend can watch at once and sits down after the get-started steps. Both of you pick a free seat at the same table.</p>,
      },
      {
        q: "Which hand beats which?",
        a: <HandRanks plain />,
      },
      {
        q: "What do the buttons do on my turn?",
        a: (
          <ul>
            <li>
              <strong>Fold</strong> <Key>F</Key> gives up the hand.
            </li>
            <li>
              <strong>Check or Call</strong> <Key>C</Key> stays in: for free, or for the amount on the button.
            </li>
            <li>
              <strong>Bet or Raise to</strong> puts in more. <Key>R</Key> goes to the amount box and <Key>Enter</Key> there sends it. Set the amount with the presets <Key>1</Key> to <Key>6</Key>, the slider, or <Key>+</Key> and <Key>-</Key>. The number is your total for this betting round.
            </li>
            <li>An all-in bet or raise asks you to press a second time. A call for all your chips does not.</li>
          </ul>
        ),
      },
      {
        q: "Can I choose my move before my turn?",
        a: <p>Yes. While you wait, tick a choice such as Check / Fold. It is sent when your turn starts, and cleared when the next cards are dealt. A queued Call for a set amount is not sent if the amount has changed.</p>,
      },
      {
        q: "What happens if my time runs out?",
        a: <p>The ring around a seat is its clock. When it runs out you check if that is free, and fold if it is not. If you let every turn run out in two hands in a row, you lose your seat and your stack goes to your lobby balance.</p>,
      },
      {
        q: "Where are the cashier, chat and settings?",
        a: (
          <>
            <p>In the drawer of the table page. The Cashier button at the top opens it, or the menu button on a small screen.</p>
            <ul>
              <li>
                <strong>Cashier:</strong> add chips and withdraw.
              </li>
              <li>
                <strong>Chat:</strong> one room for all players.
              </li>
              <li>
                <strong>Receipt:</strong> the result of the last hand, and your wallet transactions.
              </li>
              <li>
                <strong>Settings:</strong> felt color, deck colors, card size, motion, sound, and amounts in big blinds.
              </li>
              <li>
                <strong>Help:</strong> how to get out if the table stops.
              </li>
            </ul>
          </>
        ),
      },
      {
        q: "How do I leave and get my chips back?",
        a: <p>Press Leave table. Between hands, your stack returns to your lobby balance at once. During a hand you stop playing it: on your turn you check if that is free and fold if it is not, and your stack returns when the hand ends. To move it to your wallet, use Withdraw in the Cashier. Only your own wallet can receive it.</p>,
      },
    ],
  },
  {
    title: "Fairness and trouble",
    questions: [
      {
        q: "Can the operator see my cards?",
        a: (
          <p>
            Yes, in this version the operator&apos;s server can see live cards. It cannot choose who wins: the contract ranks the hands and pays the pot. <Link href="/about">Read what you have to trust</Link>.
          </p>
        ),
      },
      {
        q: "How do I check a hand?",
        a: (
          <p>
            Open Receipt after the hand and press Verify deck. Your browser rebuilds the deck from the revealed seeds and compares it with the cards that were shown. The contracts are{" "}
            <a href={PROJECT_URL}>on GitHub</a>.
          </p>
        ),
      },
      {
        q: "Am I playing against bots?",
        a: <p>At some tables, yes. The operator runs them, and each one is labeled as a bot in the lobby and at its seat. Tables without that label in the list have no house bots. Where a full table shows Take this seat on a bot, you can take that seat: the bot leaves when the current hand ends and you join the next one.</p>,
      },
      {
        q: "What is a session key?",
        a: <p>A key in your browser that signs your moves, so your wallet does not ask you each time. It can move chips only between your lobby balance and tables. It cannot withdraw them.</p>,
      },
      {
        q: "Why does the table wait after I act?",
        a: <p>Your move is a transaction, and the table goes on once the chain has included it. Adiri is a test network and its blocks come at uneven times, so some waits are longer than others. Your move shows beside your seat at once, dimmed, while the chain confirms it.</p>,
      },
      {
        q: "What if the table stops while I am seated?",
        a: <p>Open Help in the drawer. Under “If the table stops” you can leave from your own wallet, without the table server. A hand that is stuck can be voided after a waiting time, and every chip in it goes back.</p>,
      },
    ],
  },
];

/** Under the lobby for every visitor, signed in or not: only a signed-in one has balances to check. Not shown for another chain than the testnet it describes. */
export function Faq(props: SetupCheckProps) {
  if (onboardingNetwork(props.chainId) === null) return null;
  return (
    <section id="faq" className={styles.faq} aria-labelledby="faq-title">
      <h2 id="faq-title" className={styles.title}>
        Common questions
      </h2>
      <div className={styles.body}>
        <SetupCheck {...props} />
        {GROUPS.map(({ title, questions }) => (
          <div key={title}>
            <h3 className={styles.groupTitle}>{title}</h3>
            {questions.map(({ q, a }) => (
              <details key={q} className={styles.question}>
                <summary>{q}</summary>
                <div className={styles.reply}>{a}</div>
              </details>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
