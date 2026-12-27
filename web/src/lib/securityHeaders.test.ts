import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { config, proxy } from "../proxy";
import { contentSecurityPolicy } from "./csp";
import { visitorProof } from "./forward";
import { FIXED_HEADERS } from "./securityHeaders";

afterEach(() => {
  vi.unstubAllEnvs();
});

const directives = (csp: string): Record<string, string> =>
  Object.fromEntries(csp.split("; ").map((d) => [d.slice(0, d.indexOf(" ")), d.slice(d.indexOf(" ") + 1)]));

describe("contentSecurityPolicy", () => {
  const csp = directives(contentSecurityPolicy("abc", "https://api.example"));

  it("lets the page reach itself, the API over https and wss, the Adiri RPC, MetaMask's relay, and nothing else", () => {
    expect(csp["connect-src"]).toBe("'self' https://api.example wss://api.example https://rpc.adiri.tel wss://mm-sdk-relay.api.cx.metamask.io");
  });

  it("uses ws for a plain http API origin", () => {
    expect(directives(contentSecurityPolicy("abc", "http://localhost:4100"))["connect-src"]).toContain(" ws://localhost:4100 ");
  });

  it("runs only its own scripts and the inline ones that carry the nonce", () => {
    expect(csp["script-src"]).toBe("'self' 'nonce-abc'");
    expect(csp["style-src"]).toBe("'self' 'nonce-abc'");
    expect(csp["style-src-attr"]).toBe("'unsafe-inline'");
  });

  it("closes everything it does not name, and framing", () => {
    expect(csp["default-src"]).toBe("'none'");
    expect(csp["frame-ancestors"]).toBe("'none'");
    expect(csp["base-uri"]).toBe("'none'");
  });
});

describe("proxy", () => {
  const SECRET = "test-secret-value";
  const policyOf = async () => (await proxy(new NextRequest("https://site.example/about"))).headers.get("content-security-policy");

  it("gives every page its own nonce, on the response and on the request Next renders from", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    const response = await proxy(new NextRequest("https://site.example/about"));
    const policy = response.headers.get("content-security-policy");
    expect(policy).toMatch(/'nonce-[A-Za-z0-9+/=]{20,}'/);
    expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
    expect(await policyOf()).not.toBe(policy);
  });

  it("adds nothing in same-origin mode", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "");
    expect(await policyOf()).toBeNull();
  });

  // The cookie keeps the list of forwarded headers non-empty, as the host header does for a real request.
  const forged = { "x-tp-visitor-address": "198.51.100.50", "x-tp-visitor-proof": "ab".repeat(32) };
  const visit = () => proxy(new NextRequest("https://site.example/about", { headers: { cookie: "tp_session=abc", ...forged } }));
  const forwarded = (response: Response, name: string) => response.headers.get(`x-middleware-request-${name}`);
  const hosted = (secret: string = SECRET) => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    vi.stubEnv("SSR_SHARED_SECRET", secret);
  };

  function expectNoVisitorHeaders(response: Response): void {
    const names = response.headers.get("x-middleware-override-headers")?.split(",");
    expect(names).toContain("cookie");
    for (const name of Object.keys(forged)) {
      expect(names).not.toContain(name);
      expect(forwarded(response, name)).toBeNull();
    }
  }

  it("drops the visitor's own address and proof when the address is unknown", async () => {
    hosted();
    expectNoVisitorHeaders(await visit());
  });

  it("drops them in same-origin mode too, and adds no policy", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "");
    vi.stubEnv("SSR_SHARED_SECRET", SECRET);
    const response = await visit();
    expectNoVisitorHeaders(response);
    expect(response.headers.get("content-security-policy")).toBeNull();
  });

  const behindProxy = (forwardedFor: string) =>
    proxy(new NextRequest("https://site.example/about", { headers: { cookie: "tp_session=abc", "x-forwarded-for": forwardedFor, ...forged } }));
  const trusting = (secret?: string) => {
    hosted(secret);
    vi.stubEnv("TRUST_EDGE_FORWARDED_FOR", "1");
  };

  it("forwards neither header without the secret, having nothing to prove the address with", async () => {
    trusting("");
    expectNoVisitorHeaders(await behindProxy("203.0.113.9"));
  });

  async function expectVisitor(response: Response, address: string): Promise<void> {
    expect(forwarded(response, "x-tp-visitor-address")).toBe(address);
    expect(forwarded(response, "x-tp-visitor-proof")).toBe(await visitorProof(SECRET, address));
  }

  it.each(["", "0", "true"])("ignores X-Forwarded-For, which a visitor can set, when the trust flag is %j", async (flag) => {
    hosted();
    vi.stubEnv("TRUST_EDGE_FORWARDED_FOR", flag);
    expectNoVisitorHeaders(await behindProxy("203.0.113.9"));
  });

  it("takes the address from X-Forwarded-For when told to trust the edge proxy, over what the visitor sent", async () => {
    trusting();
    await expectVisitor(await behindProxy("203.0.113.9"), "203.0.113.9");
  });

  it("uses the last of two entries, the one the nearest proxy wrote", async () => {
    trusting();
    await expectVisitor(await behindProxy("198.51.100.50, 203.0.113.9"), "203.0.113.9");
  });

  it.each(["unknown", "", "203.0.113.9:443"])("names no visitor for the forwarded value %j", async (value) => {
    trusting();
    expectNoVisitorHeaders(await behindProxy(value));
  });

  it("gives prefetch requests no policy, by skipping them in the matcher", () => {
    expect(config).toEqual({
      matcher: [
        {
          source: "/((?!api/|_next/static|_next/image|favicon.svg|og.png).*)",
          missing: [
            { type: "header", key: "next-router-prefetch" },
            { type: "header", key: "purpose", value: "prefetch" },
          ],
        },
      ],
    });
  });
});

describe("next.config headers", () => {
  it("sends the fixed headers with every path of the hosted site", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    vi.resetModules();
    const rules = await (await import("../../next.config")).default.headers?.();
    expect(rules).toEqual([{ source: "/:path*", headers: Object.entries(FIXED_HEADERS).map(([key, value]) => ({ key, value })) }]);
  });
});
