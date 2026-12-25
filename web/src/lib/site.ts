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
export const INDEXED_PATHS = ["/", "/leaderboard", "/help", "/about", "/terms"];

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
