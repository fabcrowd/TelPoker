// One home per explanation (docs/UI-DESIGN.md, "Page structure and copy budgets"): an idea is told in its home, and
// everywhere else links to it. A new restatement fails here with the file's name.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = __dirname;
// Not `lib`: it is code, whose names and comments match these patterns, and the sentences it holds are status and error
// texts and the page descriptions of `lib/site.ts`.
const SCANNED = ["app", "components"];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** The file as a reader meets its words: no comments, JSX lines joined. */
const wordsOf = (path: string): string =>
  readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|\s)\/\/.*$/gm, "$1")
    .replace(/&apos;/g, "'")
    .replace(/\{" "\}/g, " ")
    .replace(/\s+/g, " ");

const FILES = SCANNED.flatMap((dir) => sources(join(SRC, dir))).map((path) => ({ name: relative(SRC, path).replaceAll("\\", "/"), words: wordsOf(path) }));

interface Idea {
  idea: string;
  pattern: RegExp;
  /** A file, or a folder when it ends in a slash. */
  homes: readonly string[];
}

const IDEAS: readonly Idea[] = [
  {
    idea: "how a hand goes on the chain",
    pattern: /hash of the server|add their own seeds|reveals? (its|the) seed|deck\b[^.]{0,30}\bfrom (all )?(those |the )?(revealed )?seeds/i,
    homes: [
      "app/about/",
      // The page for checking a hand says where the seed is revealed and what Verify deck rebuilds.
      "app/how-a-hand-is-checked/",
      // Passing mention: what the Verify deck button does.
      "components/faq/Faq.tsx",
    ],
  },
  {
    idea: "one signature, no gas",
    pattern: /one signature[^"<{}]{0,60}no gas|no gas[^"<{}]{0,60}one signature/i,
    homes: [
      "components/onboarding/SignInStep.tsx",
      "app/login/",
      // Its Sign in button asks for a signature at that spot, so it says what the signature costs.
      "components/faq/SetupCheck.tsx",
    ],
  },
  {
    idea: "what the session key is",
    // "Your session key signs, so no wallet window opens" in How a seat works is a passing mention and does not match.
    pattern: /session key (signs (your|each)|moves)|key in your browser/i,
    homes: [
      "app/about/",
      "components/table/Cashier.tsx",
      "components/faq/Faq.tsx",
      // The four trust facts, stated word for word wherever UI-DESIGN 11.1 puts them.
      "components/table/Banners.tsx",
      // Its button asks the wallet for a transaction, so it says what that transaction renews.
      "components/table/SessionKeyPrompt.tsx",
    ],
  },
  {
    idea: "what to do if the server stops",
    // What can be done, not the words "if the server stops": a heading over a link to the answer is not a restatement.
    pattern: /can (be )?void|void the hand|leave from your own wallet/i,
    // The page for checking a hand states it as a limit: what the operator can and cannot do to a hand that stalls.
    homes: ["components/table/Exits.tsx", "components/faq/Faq.tsx", "app/how-a-hand-is-checked/"],
  },
  {
    idea: "what the claim is",
    pattern: /can claim (it|them|test TEL|chips|free|once)|claim (test TEL )?once|sends (them|the chips|test TEL) to your wallet|claim button (sends|when it appears)/i,
    homes: ["components/onboarding/", "components/faq/Faq.tsx"],
  },
  {
    idea: "chips have no value",
    pattern: /\bno (real |money |cash |monetary )?value\b|\bworth nothing\b|\bnot worth (any|real) money\b/i,
    homes: [
      // Its home: the facts row every visitor sees, and the two pages it links to.
      "components/landing/Landing.tsx",
      "app/about/",
      "app/terms/",
      // The notice on every page and at every table (UI-DESIGN 11.1), kept word for word.
      "app/Footer.tsx",
      "components/table/Banners.tsx",
      // One answer, for the person who asks.
      "components/faq/Faq.tsx",
      // Notices beside the claim button, in the steps and at the table: said where the chips are taken.
      "components/onboarding/TelStep.tsx",
      "components/table/TableClaim.tsx",
    ],
  },
  {
    idea: "getting a wallet",
    // Why one is needed and which will do. A button named "Get MetaMask", or "a wallet pop-up", does not match.
    pattern: /\bneed a wallet\b|\bhas no wallet\b|\binstall (one\b|a wallet)|\bany browser wallet\b/i,
    homes: ["components/onboarding/WalletStep.tsx", "components/faq/SetupCheck.tsx", "components/faq/Faq.tsx"],
  },
  {
    idea: "adding the network",
    pattern: /can add the Adiri network|\badd(s|ing)? (the )?(Adiri\b|network\b)|(Adiri|the network) to (my|your|the) wallet|wallet still needs|not on the Adiri network/i,
    homes: ["components/onboarding/NetworkStep.tsx", "components/faq/SetupCheck.tsx", "components/faq/Faq.tsx"],
  },
  {
    idea: "how to cash out",
    // How money gets back out. "Withdraw it in the cashier" is a pointer and does not match.
    pattern: /only you can withdraw|withdrawals go only|withdraw it any time|returns to your lobby balance|withdraw in the cashier moves/i,
    homes: [
      "components/table/Cashier.tsx",
      "components/faq/Faq.tsx",
      "app/about/",
      // The fold "How a seat works" ends at leaving: its last step says where the stack goes.
      "components/lobby/HowASeatWorks.tsx",
    ],
  },
  {
    idea: "what the bots are",
    pattern: /operator runs (them|the bots)|\bhouse bots?\b|tables have bots|labell?ed as (a )?bots?\b|bots? (that )?(join|leaves? when)/i,
    homes: [
      "app/about/",
      // What the operator can do with the seats it controls, house bots among them.
      "app/how-a-hand-is-checked/",
      "components/faq/Faq.tsx",
      // The label on a bot's own profile, as the lobby labels its seat.
      "app/players/[username]/page.tsx",
      // Said at the seat controls, where a player decides to sit: what sitting does with the bots.
      "components/table/TablePage.tsx",
      // The same sentence for a visitor who watches signed out: "bots join when you sit."
      "components/table/Watching.tsx",
      // The result of a vote to add a bot, said where the vote is cast: "A bot joins the table."
      "components/table/Votes.tsx",
    ],
  },
];

const isHome = (name: string, homes: readonly string[]): boolean => homes.some((home) => (home.endsWith("/") ? name.startsWith(home) : name === home));

describe("one home per idea", () => {
  it.each(IDEAS)("$idea is told in its home only", ({ pattern, homes }) => {
    const told = FILES.filter((file) => pattern.test(file.words)).map((file) => file.name);
    // A pattern that matches nothing would guard nothing.
    expect(told.length).toBeGreaterThan(0);
    expect(told.filter((name) => !isHome(name, homes))).toEqual([]);
  });
});
