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
