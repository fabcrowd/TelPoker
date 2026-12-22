import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy } from "./lib/csp";
import { browserApiOrigin } from "./lib/origins";

const POLICY = "Content-Security-Policy";

/**
 * Gives each rendered page a Content-Security-Policy with a fresh nonce. Next.js reads the nonce from the request's policy header and puts it
 * on its own inline scripts. Only with an API origin of its own (the hosted site): same-origin mode, used by tests and local runs, has none.
 */
export function proxy(request: NextRequest): NextResponse {
  const apiOrigin = browserApiOrigin();
  if (apiOrigin === null) return NextResponse.next();
  const policy = contentSecurityPolicy(btoa(crypto.randomUUID()), apiOrigin);
  const headers = new Headers(request.headers);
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
