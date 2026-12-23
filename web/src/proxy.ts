import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy } from "./lib/csp";
import { VISITOR_ADDRESS_HEADER, VISITOR_PROOF_HEADER, visitorProof } from "./lib/forward";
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
 * It also hands the render the visitor's address with a proof that it came from here, and overwrites any values the visitor sent.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const headers = new Headers(request.headers);
  headers.delete(VISITOR_ADDRESS_HEADER);
  headers.delete(VISITOR_PROOF_HEADER);
  const visitor = visitorAddress();
  const secret = process.env.SSR_SHARED_SECRET;
  if (visitor !== null && secret) {
    headers.set(VISITOR_ADDRESS_HEADER, visitor);
    headers.set(VISITOR_PROOF_HEADER, await visitorProof(secret, visitor));
  }

  const apiOrigin = browserApiOrigin();
  if (apiOrigin === null) return NextResponse.next({ request: { headers } });
  const policy = contentSecurityPolicy(btoa(crypto.randomUUID()), apiOrigin);
  headers.set(POLICY, policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(POLICY, policy);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api/|_next/static|_next/image|favicon.svg|og.png).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
