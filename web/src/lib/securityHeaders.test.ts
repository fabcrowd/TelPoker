import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "../proxy";
import { contentSecurityPolicy } from "./csp";
import { FIXED_HEADERS } from "./securityHeaders";

afterEach(() => vi.unstubAllEnvs());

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
