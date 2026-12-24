/**
 * The proxy is the only place that knows the visitor's address, and sets both headers on every request it handles, removing what the
 * visitor sent. A request can reach a render without passing the proxy (paths the matcher skips, prefetches), so the address counts
 * only with the proof.
 */
export const VISITOR_ADDRESS_HEADER = "x-tp-visitor-address";
export const VISITOR_PROOF_HEADER = "x-tp-visitor-proof";

/** Lowercase hex HMAC-SHA256 of the address, keyed with the secret. Web Crypto, so the proxy at the edge and Node run the same code. */
export async function visitorProof(secret: string, address: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(address));
  return Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
// Only the characters of an address, so that nothing can close the URL's brackets early.
const IPV6_CHARACTERS = /^[0-9a-f.]*:[0-9a-f:.]*$/i;

/** A bare IPv4 or IPv6 address. No node:net, because the proxy may run at the edge: the URL parser checks IPv6. */
function isIpAddress(value: string): boolean {
  if (IPV4.test(value)) return true;
  if (!IPV6_CHARACTERS.test(value)) return false;
  try {
    new URL(`http://[${value}]`);
    return true;
  } catch {
    return false;
  }
}

/**
 * The last entry of an x-forwarded-for list, or null unless it is an address. Earlier entries can be the visitor's own; only the last
 * was written by the nearest proxy, so this is for a web tier that nothing but that proxy can reach.
 */
export function lastForwardedAddress(header: string | null): string | null {
  const last = header?.split(",").at(-1)?.trim() ?? "";
  return isIpAddress(last) ? last : null;
}

/**
 * Headers a server component sends to the API on the visitor's behalf. The API trusts x-forwarded-for
 * only from its configured proxies, so the chain is passed on as received: the edge in front of the
 * web tier wrote it, and the API picks the right-most untrusted address from it.
 */
export function buildApiHeaders(cookie: string, forwardedFor: string | null): Record<string, string> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  const chain = forwardedFor?.trim();
  if (chain) headers["x-forwarded-for"] = chain;
  return headers;
}

/**
 * Tells the API which visitor a server-to-server call is for, so its rate limits count the visitor and not the web host. The secret proves
 * that the call comes from this web tier. Empty without the secret, or when the visitor's address is unknown.
 */
export function buildSsrIdentity(secret: string | undefined, visitor: string | null): Record<string, string> {
  // The address comes from the proxy, the one place that knows where it can be trusted from: Netlify's request context at
  // the edge, or on our own host the last x-forwarded-for entry, which our reverse proxy wrote. On Netlify, inside the page
  // function both x-nf-client-connection-ip and the function's own context hold an internal Netlify address (measured
  // 2026-12-22), and x-forwarded-for is no substitute there because a visitor can set it.
  return secret && visitor ? { "x-tp-ssr-secret": secret, "x-tp-client-ip": visitor } : {};
}
