import { ADIRI_PRESET_ENV } from "@telcoinpoker/shared";

const originOf = (url: string): string => new URL(url.trim()).origin;
/** The relay that carries requests between a phone's browser and the MetaMask app (`lib/remoteWallet.ts`); the library fixes its address. */
const METAMASK_RELAY = "wss://mm-sdk-relay.api.cx.metamask.io";

/** The page's Content-Security-Policy: what the app uses, and nothing else. Wallet extensions run outside the page's policy. */
export function contentSecurityPolicy(nonce: string, apiOrigin: string): string {
  const socketOrigin = apiOrigin.replace(/^http/, "ws");
  const rpcOrigins = (ADIRI_PRESET_ENV.TELCOIN_RPC_URLS ?? "").split(",").filter(Boolean).map(originOf);
  return [
    "default-src 'none'",
    // Next.js puts the page's data in inline scripts, and gives them this nonce. Its chunks are files of this origin.
    `script-src 'self' 'nonce-${nonce}'`,
    `style-src 'self' 'nonce-${nonce}'`,
    // The table and the lobby place seats and chips with style attributes, which cannot carry a nonce.
    "style-src-attr 'unsafe-inline'",
    "img-src 'self'",
    "font-src 'self'",
    "manifest-src 'self'",
    `connect-src ${["'self'", apiOrigin, socketOrigin, ...rpcOrigins, METAMASK_RELAY].join(" ")}`,
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}
