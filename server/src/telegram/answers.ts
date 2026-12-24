// The bot's own short answers to the site's common questions (web/src/components/faq/Faq.tsx holds the site's). They name
// the site's buttons, so change them together. Plain text: it is escaped when it is put into a message.
import { ADIRI_DISPLAY_UNIT, formatUnitAmount } from "@telcoinpoker/shared";
import { SITE_PATHS } from "./sitePaths";

export const TOPICS = [
  { id: "chips", title: "Getting chips" },
  { id: "around", title: "Finding your way around" },
  { id: "trust", title: "Fairness and trouble" },
] as const;

export type TopicId = (typeof TOPICS)[number]["id"];

export interface Answer {
  id: string;
  topic: TopicId;
  question: string;
  /** Words and phrases a typed question is matched against. */
  keywords: readonly string[];
  text: string;
  /** The site page to read more on. */
  path: string;
}

const CHIPS_PER_TEL = formatUnitAmount(10n ** 18n, ADIRI_DISPLAY_UNIT);
const { home, about } = SITE_PATHS;

export const ANSWERS: readonly Answer[] = [
  {
    id: "get-chips",
    topic: "chips",
    question: "How do I get chips to play?",
    keywords: ["get chips", "free chips", "claim", "get test tel", "start playing"],
    text: "Open the site, connect your wallet, sign in and pick a username. Press the claim button when it appears. Then open a table, open the Cashier, press Add chips, and press Sit here at a free seat. The test chips have no value.",
    path: home,
  },
  {
    id: "faucet",
    topic: "chips",
    question: "Do I need a faucet?",
    keywords: ["faucet", "run out"],
    text: "No. The site sends some test TEL when you press the claim button. Telcoin's public Adiri faucet is a separate site and a second source. Test TEL has no value.",
    path: home,
  },
  {
    id: "chips-worth",
    topic: "chips",
    question: "Are chips worth anything?",
    keywords: ["worth", "value", "money", "real money", "cash out chips", "buy chips", "buy", "price"],
    text: `No. Chips are how the site shows test TEL: ${CHIPS_PER_TEL} chips = 1 test TEL. They have no value. We never sell TEL. You cannot buy chips here or cash them out for money.`,
    path: SITE_PATHS.terms,
  },
  {
    id: "wallet",
    topic: "chips",
    question: "Which wallet do I need, and can I play on a phone?",
    keywords: ["which wallet", "metamask", "phone", "mobile", "install"],
    text: "Any browser wallet that can add the Adiri network, such as MetaMask. On a phone, open the site in the browser inside your wallet app.",
    path: SITE_PATHS.login,
  },
  {
    id: "balances",
    topic: "chips",
    question: "What are my wallet, lobby balance and stack?",
    keywords: ["lobby balance", "stack", "balance"],
    text: "Wallet: chips only you can move. Lobby balance: chips a contract holds for you, ready for a buy-in. Stack: your chips at the table. The stack goes back to your lobby balance when you leave.",
    path: home,
  },
  {
    id: "top-up",
    topic: "chips",
    question: "Can I add chips while I am seated?",
    keywords: ["top up", "rebuy", "add chips", "while seated", "reload"],
    text: "Not while you still have chips. When you run out, your seat is held for 60 seconds and the table asks whether to top up. Auto top up in Table settings does it for you. Or leave and sit down with a larger buy-in.",
    path: home,
  },
  {
    id: "hand-cost",
    topic: "chips",
    question: "What does a hand cost?",
    keywords: ["fee", "rake", "cost", "gas"],
    text: "Each hand you are dealt into costs a small fee in chips, which repays the gas. Hands that reach the flop also pay a rake, a capped share of the pot. The table and the Cashier show the fee.",
    path: home,
  },
  {
    id: "pick-table",
    topic: "around",
    question: "How do I pick a table?",
    keywords: ["pick a table", "which table", "find a table", "watch", "spectate"],
    text: "The table list shows blinds, buy-in range and free seats. Press Sit to open a table. You can watch without a seat. Some tables have bots that join when you sit. Send /tables to see them now.",
    path: home,
  },
  {
    id: "friend",
    topic: "around",
    question: "How do I play with a friend?",
    keywords: ["friend", "invite", "together"],
    text: "Open a table, then the drawer (the Cashier button, or the menu on a small screen). In the Help tab press Invite a friend. Your friend can watch at once and sits down after the get-started steps.",
    path: home,
  },
  {
    id: "hand-ranks",
    topic: "around",
    question: "Which hand beats which?",
    keywords: ["beat", "hand rank", "ranking", "flush", "straight", "full house"],
    text: "From high to low: royal flush, straight flush, four of a kind, full house, flush, straight, three of a kind, two pair, one pair, high card.",
    path: home,
  },
  {
    id: "turn-buttons",
    topic: "around",
    question: "What do the buttons do on my turn?",
    keywords: ["button", "fold", "raise", "call", "check", "bet", "shortcut", "all in"],
    text: "Fold (F) gives up the hand. Check or Call (C) stays in. Bet or Raise to puts in more (R, then Enter). The number is your total for this betting round. An all-in bet or raise asks for a second press.",
    path: home,
  },
  {
    id: "pre-action",
    topic: "around",
    question: "Can I choose my move before my turn?",
    keywords: ["before my turn", "pre action", "in advance", "queue"],
    text: "Yes. While you wait, tick a choice such as Check / Fold. It is sent when your turn starts and cleared when the next cards are dealt. A queued Call is not sent if the amount has changed.",
    path: home,
  },
  {
    id: "timeout",
    topic: "around",
    question: "What happens if my time runs out?",
    keywords: ["time runs out", "timeout", "timed out", "clock", "lost my seat"],
    text: "The ring around a seat is its clock. When it runs out you check if that is free and fold if not. Two hands in a row of that and you lose your seat; your stack goes to your lobby balance.",
    path: home,
  },
  {
    id: "drawer",
    topic: "around",
    question: "Where are the cashier, chat and settings?",
    keywords: ["cashier", "chat", "setting", "sound", "receipt", "drawer"],
    text: "In the drawer of the table page. The Cashier button at the top opens it, or the menu button on a small screen. It has the Cashier, Chat, Receipt, Settings and Help tabs.",
    path: home,
  },
  {
    id: "leave",
    topic: "around",
    question: "How do I leave and get my chips back?",
    keywords: ["leave", "withdraw", "cash out", "get back", "stand up"],
    text: "Press Leave table. Your stack returns to your lobby balance between hands, or when the current hand ends. To move it to your wallet, use Withdraw in the Cashier. Only your own wallet can receive it.",
    path: home,
  },
  {
    id: "see-cards",
    topic: "trust",
    question: "Can the operator see my cards?",
    keywords: ["operator", "see my cards", "see cards", "cheat", "rigged", "fair"],
    text: "Yes. The operator can see live cards in v1. It cannot choose who wins: the contract ranks the hands and pays the pot. Every card becomes public after the hand settles. The contracts are not audited.",
    path: about,
  },
  {
    id: "check-hand",
    topic: "trust",
    question: "How do I check a hand?",
    keywords: ["check a hand", "verify", "audit", "deck", "proof"],
    text: "Open Receipt after the hand and press Verify deck. Your browser rebuilds the deck from the revealed seeds and compares it with the cards shown. Every card becomes public after the hand settles.",
    path: about,
  },
  {
    id: "bots",
    topic: "trust",
    question: "Am I playing against bots?",
    keywords: ["bot", "robot", "real people"],
    text: "At some tables, yes. The operator runs them, and each is labeled as a bot in the lobby and at its seat. Where a full table shows Take this seat on a bot, you can take that seat.",
    path: about,
  },
  {
    id: "session-key",
    topic: "trust",
    question: "What is a session key?",
    keywords: ["session key"],
    text: "A key in your browser that signs your moves, so your wallet does not ask each time. The session key moves TEL only between your lobby balance and tables. It cannot withdraw.",
    path: about,
  },
  {
    id: "waiting",
    topic: "trust",
    question: "Why does the table wait after I act?",
    keywords: ["wait", "slow", "lag", "delay", "dimmed"],
    text: "Your move is a transaction, and the table goes on once the chain has included it. Adiri is a test network and its blocks come at uneven times. Your move shows dimmed beside your seat meanwhile.",
    path: about,
  },
  {
    id: "stopped",
    topic: "trust",
    question: "What if the table stops while I am seated?",
    keywords: ["table stop", "stuck", "frozen", "crash", "server down", "void"],
    text: "Open Help in the drawer. Under If the table stops you can leave from your own wallet, without the table server. A stuck hand can be voided after a waiting time, and every chip in it goes back.",
    path: about,
  },
];
