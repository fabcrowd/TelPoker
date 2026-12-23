/** The proxy sets this on every request it handles and removes any value the visitor sent. */
export const VISITOR_ADDRESS_HEADER = "x-tp-visitor-address";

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
  // The address comes from the proxy, which reads Netlify's request context at the edge. Inside the page function both
  // x-nf-client-connection-ip and the function's own context hold an internal Netlify address (measured 2026-12-22), and
  // x-forwarded-for is no substitute because a visitor can set it.
  return secret && visitor ? { "x-tp-ssr-secret": secret, "x-tp-client-ip": visitor } : {};
}
