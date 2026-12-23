import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy } from "./lib/csp";
import { VISITOR_ADDRESS_HEADER } from "./lib/forward";
import { browserApiOrigin } from "./lib/origins";

const POLICY = "Content-Security-Policy";

/** The visitor's address from Netlify's request context, or null when unknown (no Netlify global, or outside a request). */
function visitorAddress(): string | null {
  const ip = (globalThis as { Netlify?: { context?: { ip?: unknown } | null } }).Netlify?.context?.ip;
  return typeof ip === "string" ? ip.trim() || null : null;
}

/**
 * Gives each rendered page a Content-Security-Policy with a fresh nonce. Next.js reads the nonce from the request's policy header and puts it
 * on its own inline scripts. Only with an API origin of its own (the hosted site): same-origin mode, used by tests and local runs, has none.
 *
 * It also hands the render the visitor's address, which is known only here, and overwrites any value the visitor sent. A prefetch gets no
 * policy; that is decided here and not in the matcher, so that a visitor cannot skip the overwrite by sending a prefetch header.
 */
export function proxy(request: NextRequest): NextResponse {
  const headers = new Headers(request.headers);
  headers.delete(VISITOR_ADDRESS_HEADER);
  const visitor = visitorAddress();
  if (visitor !== null) headers.set(VISITOR_ADDRESS_HEADER, visitor);

  const prefetch = request.headers.has("next-router-prefetch") || request.headers.get("purpose") === "prefetch";
  const apiOrigin = browserApiOrigin();
  if (prefetch || apiOrigin === null) return NextResponse.next({ request: { headers } });

  const policy = contentSecurityPolicy(btoa(crypto.randomUUID()), apiOrigin);
  headers.set(POLICY, policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(POLICY, policy);
  return response;
}

export const config = {
  matcher: [{ source: "/((?!api/|_next/static|_next/image|favicon.svg|og.png).*)" }],
};
