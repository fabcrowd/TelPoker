import type { Metadata } from "next";
import { siteOrigin } from "./origins";

export const SITE_NAME = "TelcoinPoker";
export const SITE_DESCRIPTION =
  "No-limit hold'em on Telcoin's Adiri testnet. Blinds, bets, deals and results are transactions on chain. Played with test TEL, which has no value.";
export const PROJECT_URL = "https://github.com/fabcrowd/TelPoker";

/** Drawn by scripts/og-image.mjs. */
export const OG_IMAGE = { url: "/og.png", width: 1200, height: 630, alt: "TelcoinPoker: hold'em on the Adiri testnet, played with test TEL" };

/** The pages a search engine should list. */
export const INDEXED_PATHS = ["/", "/leaderboard", "/about", "/terms"];

/** Title and description of the Open Graph and Twitter cards are left out: Next.js fills them from each page's own. */
export function siteMetadata(): Metadata {
  const origin = siteOrigin();
  return {
    ...(origin === null ? {} : { metadataBase: new URL(origin) }),
    title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
    description: SITE_DESCRIPTION,
    icons: { icon: "/favicon.svg" },
    openGraph: { type: "website", siteName: SITE_NAME, images: [OG_IMAGE] },
    twitter: { card: "summary_large_image", images: [OG_IMAGE] },
  };
}
