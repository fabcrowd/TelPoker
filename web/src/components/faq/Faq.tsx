"use client";

import { ADIRI_FAUCET_URL } from "@telcoinpoker/shared";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PROJECT_URL } from "../../lib/site";
import { signedKeyWords } from "../../lib/onboarding/directClaim";
import { onboardingNetwork, useSharedOnboarding } from "../onboarding/OnboardingScope";
import { Fold } from "../Fold";
import { HandRanks } from "../table/HandRanks";
import styles from "./Faq.module.css";

interface Question {
  /** The answer's address on /help. The prefix keeps it apart from every other id of the site. */
  id: string;
  q: string;
  a: ReactNode;
}

const Key = ({ children }: { children: string }) => <kbd className={styles.key}>{children}</kbd>;

/** The way to chips as this server offers it: one signed message where it can pay the lobby balance, else the wallet and the Cashier. */
function GetChips() {
  const direct = useSharedOnboarding()?.onboarding.faucet?.direct;
  return (
    <ol>
      <li>
        Start with <a href="#setup">Your setup</a> above.
      </li>
      {direct ? (
        <li>Press Get free chips when it appears and sign one message in your wallet: no fee. {signedKeyWords(direct.maxExpirySeconds)} This site puts the chips in your lobby balance, so you need no TEL of your own and no faucet. Each account can claim once, and each network a few times a day.</li>
      ) : (
        <>
          <li>Press the claim button when it appears. This site sends the chips to your wallet, so you need no TEL of your own and no faucet. Each account can claim once, and each network a few times a day.</li>
          <li>Open a table, then the Cashier, and press Add chips.</li>
        </>
      )}
      <li>{direct ? "Open a table, press" : "Press"} Sit here at a free seat and choose your buy-in.</li>
    </ol>
  );
}

// Each answer states what PLAN 3.12, the lobby and the table page do, with their own button names; change them together.
// It names no amounts, because the claim, the buy-ins and the fees are settings of the server and its tables.
// What /about or /terms already says is not repeated here: the answer links there.
const GROUPS: readonly { title: string; questions: readonly Question[] }[] = [
  {
    title: "Getting chips",
    questions: [
      {
        id: "q-get-chips",
        q: "How do I get chips to play?",
        a: <GetChips />,
      },
      {
        id: "q-faucet",
        q: "Do I need a faucet?",
        a: (
          <p>
            No. The claim button sends test TEL. Telcoin&apos;s{" "}
            <a href={ADIRI_FAUCET_URL} target="_blank" rel="noopener noreferrer">
              public Adiri faucet
            </a>
            , a separate site, is a second source when your claim is used or the day&apos;s claims are gone.
          </p>
        ),
      },
      {
        id: "q-chips-value",
        q: "Are chips worth anything?",
        a: (
          <p>
            No. They have no value, and you cannot buy chips here or cash them out for money. 10,000,000 chips = 1 test TEL, and your wallet shows the amount in TEL. <Link href="/about#chips">About chips</Link>.
          </p>
        ),
      },
      {
        id: "q-wallet",
        q: "Which wallet do I need, and can I play on a phone?",
        a: (
          <p>
            Any browser wallet that can add the Adiri network, such as{" "}
            <a href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">
              MetaMask
            </a>
            . On a phone, use your wallet app&apos;s browser; without a wallet, sign-in opens the MetaMask app. Signing in is one short message with no password and no gas, and it cannot move your TEL. The first time, you pick a username and a country that other players see; your profile page does not show your wallet address.
          </p>
        ),
      },
      {
        id: "q-balances",
        q: "What are my wallet, lobby balance and stack?",
        a: (
          <ul>
            <li>
              <strong>Wallet:</strong> chips only you can move.
            </li>
            <li>
              <strong>Lobby balance:</strong> held by a contract for you.
            </li>
            <li>
              <strong>At this table:</strong> your stack, which returns to your lobby balance when you leave.
            </li>
          </ul>
        ),
      },
      {
        id: "q-add-chips",
        q: "Can I add chips while I am seated?",
        a: <p>Not while you have chips. When you run out, your seat is held for 60 seconds and you can top up from your lobby balance; <strong>Auto top up</strong> in <strong>Table settings</strong> does it without asking. For a bigger stack, leave and sit down again.</p>,
      },
      {
        id: "q-cost",
        q: "What does a hand cost?",
        a: <p>A small fee in chips per hand, which repays the gas, and a capped rake from pots that reach the flop. The Cashier shows the fee.</p>,
      },
    ],
  },
  {
    title: "Finding your way around",
    questions: [
      {
        id: "q-start",
        q: "I have never played poker. Where do I start?",
        a: (
          <p>
            Read <Link href="/learn">How to play</Link>, then try a <Link href="/practice">practice hand</Link> against computer players. Nothing is at stake.
          </p>
        ),
      },
      {
        id: "q-pick-table",
        q: "How do I pick a table?",
        a: <p>The <Link href="/#tables">table list</Link> shows blinds, buy-ins and free seats. Press Sit to open a table; you can watch first. Some tables have bots that join when you sit.</p>,
      },
      {
        id: "q-friend",
        q: "How do I play with a friend?",
        a: <p>Open a table, press Invite, then Copy link, and send it. Your friend watches at once and picks a seat after the get-started steps.</p>,
      },
      {
        id: "q-hand-ranks",
        q: "Which hand beats which?",
        a: (
          <>
            <HandRanks plain />
            <Link className={styles.more} href="/learn#which-hand-wins">
              How to play
            </Link>
          </>
        ),
      },
      {
        id: "q-turn-buttons",
        q: "What do the buttons do on my turn?",
        a: (
          <ul>
            <li>
              <strong>Fold</strong> <Key>F</Key> gives up the hand.
            </li>
            <li>
              <strong>Check or Call</strong> <Key>C</Key> stays in.
            </li>
            <li>
              <strong>Bet or Raise to</strong>: <Key>R</Key> goes to the amount box, <Key>Enter</Key> sends. Presets <Key>1</Key> to <Key>6</Key>, the slider, <Key>+</Key> and <Key>-</Key> set your total for the round.
            </li>
            <li>An all-in bet or raise needs a second press. A call for all your chips does not.</li>
          </ul>
        ),
      },
      {
        id: "q-pre-action",
        q: "Can I choose my move before my turn?",
        a: <p>Yes. Tick a choice such as Check / Fold; it is sent when your turn starts and cleared at the next deal. A queued Call is dropped if the amount changes.</p>,
      },
      {
        id: "q-time-out",
        q: "What happens if my time runs out?",
        a: <p>The ring around your seat is your clock. When it runs out you check if free, else fold. Miss every turn two hands in a row and you lose your seat; your stack goes to your lobby balance.</p>,
      },
      {
        id: "q-drawer",
        q: "Where are the cashier, chat and settings?",
        a: (
          <>
            <p>Chat has its own button. The rest is in the table&apos;s menu, opened by the Cashier or menu button.</p>
            <ul>
              <li>
                <strong>Cashier:</strong> add and withdraw chips.
              </li>
              <li>
                <strong>Chat:</strong> Table, written by this table&apos;s players, and Global, for all.
              </li>
              <li>
                <strong>Receipt:</strong> last hand and your transactions.
              </li>
              <li>
                <strong>Settings:</strong> felt and deck colors, card size, motion, sound, amounts in big blinds.
              </li>
              <li>
                <strong>Help:</strong> if the table stops.
              </li>
            </ul>
          </>
        ),
      },
      {
        id: "q-leave",
        q: "How do I leave and get my chips back?",
        a: <p>Press Leave table. Your stack returns to your lobby balance, after the hand if you are in one (you check or fold). Withdraw in the Cashier moves it to your wallet, and only yours.</p>,
      },
    ],
  },
  {
    title: "Fairness and trouble",
    questions: [
      {
        id: "q-operator-cards",
        q: "Can the operator see my cards?",
        a: (
          <p>
            Yes. The operator can see live cards in v1. It can drop a hand before it settles and, where it controls a seat (a house bot or any other), choose the deck. Read <Link href="/how-a-hand-is-checked">how a hand is checked</Link>.
          </p>
        ),
      },
      {
        id: "q-check-hand",
        q: "How do I check a hand?",
        a: (
          <p>
            Open Receipt and press Verify deck. Your browser rebuilds the deck and checks the board and the shown cards against the revealed seeds. The contracts are <a href={PROJECT_URL}>on GitHub</a>.
          </p>
        ),
      },
      {
        id: "q-bots",
        q: "Am I playing against bots?",
        a: <p>At some tables, yes. The operator runs them, and each one is labeled as a bot in the lobby and at its seat. Tables without that label in the list have no house bots. Where a full table shows Take this seat on a bot, you can take that seat: the bot leaves when the current hand ends and you join the next one.</p>,
      },
      {
        id: "q-session-key",
        q: "What is a session key?",
        a: <p>A key in your browser that signs your moves, so your wallet does not ask each time. You set it up from your own wallet, in the Cashier. It moves chips only between your lobby balance and tables, and cannot withdraw them.</p>,
      },
      {
        id: "q-waiting",
        q: "Why does the table wait after I act?",
        a: (
          <p>
            The table goes on once the chain has included your move, and Adiri&apos;s blocks come at uneven times. Your move shows at once, dimmed, until then. <Link href="/about#how-a-hand-works">How it works</Link>.
          </p>
        ),
      },
      {
        id: "q-table-stops",
        q: "What if the table stops while I am seated?",
        a: <p>Open Help in the drawer. Under “If the table stops” you can leave from your own wallet, without the table server. A stuck hand can be voided after a waiting time, once open turns are timed out. Every chip in it then goes back.</p>,
      },
    ],
  },
];

export const QUESTION_IDS: readonly string[] = GROUPS.flatMap((group) => group.questions.map((question) => question.id));

/** The common questions of /help. Not shown for another chain than the testnet they describe: one line stands there instead. */
export function Faq({ chainId }: { chainId: number | null }) {
  if (onboardingNetwork(chainId) === null) {
    return (
      <p>
        The setup check and the common questions are written for the Adiri testnet, and this site runs on another network. <Link href="/about">How it works</Link> explains the game.
      </p>
    );
  }
  return <Questions />;
}

function Questions() {
  const list = useRef<HTMLElement>(null);
  const [allOpen, setAllOpen] = useState(false);
  const folds = (): HTMLDetailsElement[] => [...(list.current?.querySelectorAll("details") ?? [])];

  // A toggle does not bubble, so it is heard on the way down. It also tells when the reader closes one by hand.
  useEffect(() => {
    const section = list.current;
    const onToggle = (): void => setAllOpen(folds().every((one) => one.open));
    section?.addEventListener("toggle", onToggle, true);
    return () => section?.removeEventListener("toggle", onToggle, true);
  }, []);

  useEffect(() => {
    const openFromAddress = (): void => {
      const target = folds().find((one) => `#${one.id}` === window.location.hash);
      if (!target) return;
      target.open = true;
      target.scrollIntoView({ block: "start" });
    };
    openFromAddress();
    window.addEventListener("hashchange", openFromAddress);
    return () => window.removeEventListener("hashchange", openFromAddress);
  }, []);

  function toggleAll(): void {
    for (const one of folds()) one.open = !allOpen;
    setAllOpen(!allOpen);
  }

  return (
    <section id="questions" ref={list} className={styles.faq} aria-labelledby="questions-title">
      <div className={styles.head}>
        <h2 id="questions-title" className={styles.title}>
          Common questions
        </h2>
        <button type="button" className="btn btn-secondary" onClick={toggleAll}>
          {allOpen ? "Close all" : "Open all"}
        </button>
      </div>
      {GROUPS.map(({ title, questions }) => (
        <div key={title}>
          <h3 className={styles.groupTitle}>{title}</h3>
          {questions.map(({ id, q, a }) => (
            <Fold key={id} id={id} summary={q}>
              {a}
            </Fold>
          ))}
        </div>
      ))}
    </section>
  );
}
