import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy } from "./lib/csp";
import { lastForwardedAddress, VISITOR_ADDRESS_HEADER, VISITOR_PROOF_HEADER, visitorProof } from "./lib/forward";
import { browserApiOrigin } from "./lib/origins";

const POLICY = "Content-Security-Policy";

/**
 * The visitor's address, or null when unknown. Netlify names it in its request context. On our own host the only way in is our reverse
 * proxy, which replaces the visitor's X-Forwarded-For with the address it saw; TRUST_EDGE_FORWARDED_FOR says that this is so, because
 * anywhere else a visitor can set the header.
 */
function visitorAddress(request: NextRequest): string | null {
  const ip = (globalThis as { Netlify?: { context?: { ip?: unknown } | null } }).Netlify?.context?.ip;
  const fromNetlify = typeof ip === "string" ? ip.trim() : "";
  if (fromNetlify) return fromNetlify;
  if (process.env.TRUST_EDGE_FORWARDED_FOR !== "1") return null;
  return lastForwardedAddress(request.headers.get("x-forwarded-for"));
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
  const visitor = visitorAddress(request);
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
