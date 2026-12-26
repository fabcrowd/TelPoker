import type { Metadata } from "next";
import { siteOrigin } from "./origins";

export const SITE_NAME = "TelcoinPoker";
export const SITE_DESCRIPTION =
  "No-limit hold'em on Telcoin's Adiri testnet. Blinds, bets, deals and results are transactions on chain. Played with test TEL, which has no value.";
export const PROJECT_URL = "https://github.com/fabcrowd/TelPoker";
/** The site's own Telegram group (docs/LAUNCH.md 9b). Its help bot names this site's buttons, so no other group goes here. */
export const COMMUNITY_URL = "https://t.me/telcoinpoker";

/** --ink-900 of globals.css, the page's ground: the browser's bar and the installed app take it. */
export const GROUND_COLOR = "#0b0f12";

/** Drawn by scripts/og-image.mjs, like the icons in public/icons/. */
export const OG_IMAGE = { url: "/og.png", width: 1200, height: 630, alt: "TelcoinPoker: no-limit hold'em on the Adiri testnet. A brass lamp in the shape of a spade lights two cards on a poker table." };

/** The pages a search engine should list. */
export const INDEXED_PATHS = ["/", "/leaderboard", "/help", "/learn", "/practice", "/about", "/how-a-hand-is-checked", "/terms"];

/** Each page's own search description, 110 to 160 characters. app/siteMetadata.test.ts pins them. */
export const PAGE_DESCRIPTIONS = {
  home: "No-limit hold'em on Telcoin's Adiri test network. Play with free chips that have no value. Blinds, bets, deals and results are transactions on chain.",
  leaderboard: "Player rankings on the TelcoinPoker test network by winnings, big blinds per 100 hands and hands played. Chips are free and have no value.",
  help: "Check your wallet, network and balances, and read the common questions about playing on TelcoinPoker's test network.",
  learn: "No-limit hold'em in two minutes: how a hand goes, your moves, which hand wins, and the words you will meet at the table.",
  about: "What TelcoinPoker is, how a hand works on chain, what chips on the test network are, and what you have to trust the operator with.",
  terms: "The terms for using the TelcoinPoker testnet: test tokens only, no warranty, public hand data, and balances that can be lost.",
  login: "Sign in to TelcoinPoker with your wallet to get a seat on the test network. One signature opens your account, with no password and no transaction.",
  handCheck: "What the contract decides in a hand on the Adiri test network, what the operator can and cannot do, and how to check a hand yourself.",
  notFound: "There is no page at this address. TelcoinPoker is a no-limit hold'em room on the Adiri test network, played with free chips that have no value.",
};

/** For the practice page, which is listed in INDEXED_PATHS. */
export const PRACTICE_TITLE = "Practice table";
export const PRACTICE_DESCRIPTION =
  "Practice no-limit hold'em against computer players with no wallet and nothing at stake. A way to learn the game before you sit at a table.";

export function tableDescription(id: string): string {
  return `Table ${id} on TelcoinPoker: no-limit hold'em on the Adiri test network. Watch the hand in play, or sit down with free chips that have no value.`;
}

export function playerDescription(name: string): string {
  return `${name}'s profile on TelcoinPoker: hands played and results at no-limit hold'em on the Adiri test network, where chips have no value.`;
}

/** Title and description of the Open Graph and Twitter cards are left out: Next.js fills them from each page's own. */
export function siteMetadata(): Metadata {
  const origin = siteOrigin();
  return {
    ...(origin === null ? {} : { metadataBase: new URL(origin) }),
    title: { default: `${SITE_NAME} | No-limit hold'em on the Adiri testnet`, template: `%s | ${SITE_NAME}` },
    description: SITE_DESCRIPTION,
    applicationName: SITE_NAME,
    icons: { icon: "/favicon.svg", apple: { url: "/icons/apple-touch-icon.png", sizes: "180x180" } },
    openGraph: { type: "website", locale: "en_US", siteName: SITE_NAME, images: [OG_IMAGE] },
    twitter: { card: "summary_large_image", images: [OG_IMAGE] },
  };
}
