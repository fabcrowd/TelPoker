import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { config, proxy } from "../proxy";
import { contentSecurityPolicy } from "./csp";
import { FIXED_HEADERS } from "./securityHeaders";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const directives = (csp: string): Record<string, string> =>
  Object.fromEntries(csp.split("; ").map((d) => [d.slice(0, d.indexOf(" ")), d.slice(d.indexOf(" ") + 1)]));

describe("contentSecurityPolicy", () => {
  const csp = directives(contentSecurityPolicy("abc", "https://api.example"));

  it("lets the page reach itself, the API over https and wss, and the Adiri RPC, and nothing else", () => {
    expect(csp["connect-src"]).toBe("'self' https://api.example wss://api.example https://rpc.adiri.tel");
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
  const policyOf = () => proxy(new NextRequest("https://site.example/about")).headers.get("content-security-policy");

  it("gives every page its own nonce, on the response and on the request Next renders from", () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    const response = proxy(new NextRequest("https://site.example/about"));
    const policy = response.headers.get("content-security-policy");
    expect(policy).toMatch(/'nonce-[A-Za-z0-9+/=]{20,}'/);
    expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
    expect(policyOf()).not.toBe(policy);
  });

  it("adds nothing in same-origin mode", () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "");
    expect(policyOf()).toBeNull();
  });

  // The cookie keeps the list of forwarded headers non-empty, as the host header does for a real request.
  const visit = (headers: Record<string, string>) =>
    proxy(new NextRequest("https://site.example/about", { headers: { cookie: "tp_session=abc", ...headers } }));
  const forwarded = (response: ReturnType<typeof proxy>, name: string) => response.headers.get(`x-middleware-request-${name}`);
  const forged = { "x-tp-visitor-address": "198.51.100.50" };

  function expectNoVisitorAddress(response: ReturnType<typeof proxy>): void {
    expect(response.headers.get("x-middleware-override-headers")?.split(",")).toContain("cookie");
    expect(response.headers.get("x-middleware-override-headers")?.split(",")).not.toContain("x-tp-visitor-address");
    expect(forwarded(response, "x-tp-visitor-address")).toBeNull();
  }

  it("hands the render the address Netlify saw, over one the visitor sent", () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    vi.stubGlobal("Netlify", { context: { ip: "203.0.113.9" } });
    expect(forwarded(visit(forged), "x-tp-visitor-address")).toBe("203.0.113.9");
  });

  it("drops the visitor's own address header when Netlify gives none", () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    expectNoVisitorAddress(visit(forged));
  });

  it("drops it on a prefetch too, which gets no policy", () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    for (const prefetch of [{ "next-router-prefetch": "1" }, { purpose: "prefetch" }] as Record<string, string>[]) {
      const response = visit({ ...forged, ...prefetch });
      expectNoVisitorAddress(response);
      expect(response.headers.get("content-security-policy")).toBeNull();
      expect(forwarded(response, "content-security-policy")).toBeNull();
    }
  });

  it("drops it in same-origin mode", () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "");
    expectNoVisitorAddress(visit(forged));
  });

  it("forwards no other request header as the visitor address", () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    expectNoVisitorAddress(visit({ "x-nf-client-connection-ip": "198.51.100.50" }));
  });

  it("runs on prefetch requests too, so no request header can skip it", () => {
    expect(config.matcher[0]).not.toHaveProperty("missing");
  });
});

describe("netlify.toml", () => {
  // Netlify applies its own headers to static files only; next.config.ts sends the same ones with the rendered pages.
  const toml = readFileSync(resolve(process.cwd(), "../netlify.toml"), "utf8");

  it("sends the same fixed headers with static files", () => {
    for (const [name, value] of Object.entries(FIXED_HEADERS)) expect(toml).toContain(`${name} = "${value}"`);
  });

  it("holds no secret and no API origin", () => {
    expect(toml).not.toMatch(/SSR_SHARED_SECRET\s*=|api\.telcoinpoker\.com/);
  });
});
