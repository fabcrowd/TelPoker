import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const visitor = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ toString: () => "tp_session=abc" }), headers: async () => visitor.headers }));
const netlify = vi.hoisted(() => ({ getContext: vi.fn<() => { ip: string }>() }));
vi.mock("@netlify/functions", () => ({ getContext: netlify.getContext }));

import { serverApi } from "./server-api";

const SECRET = "test-secret-value";
let fetchMock: ReturnType<typeof vi.fn>;

/** What getContext does outside a Netlify function: next build, vitest, a local server. */
function noContext(): never {
  throw new Error("getContext() can only be called within a Netlify serverless function's request handler or one of its async children.");
}

beforeEach(() => {
  netlify.getContext.mockReset().mockImplementation(noContext);
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: null })));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function sent(headers: Record<string, string>): Promise<{ url: string; headers: Record<string, string> }> {
  visitor.headers = new Headers(headers);
  await serverApi("/me");
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  return { url, headers: init.headers as Record<string, string> };
}

describe("serverApi", () => {
  it("sends the secret and the address Netlify saw", async () => {
    vi.stubEnv("SSR_SHARED_SECRET", SECRET);
    netlify.getContext.mockReturnValue({ ip: "203.0.113.9" });
    const { headers } = await sent({ "x-forwarded-for": "198.51.100.7, 10.0.0.2" });
    expect(headers).toMatchObject({ "x-tp-ssr-secret": SECRET, "x-tp-client-ip": "203.0.113.9", cookie: "tp_session=abc" });
  });

  it("takes the address from Netlify's request context, never from a request header", async () => {
    vi.stubEnv("SSR_SHARED_SECRET", SECRET);
    netlify.getContext.mockReturnValue({ ip: "203.0.113.9" });
    const { headers } = await sent({ "x-nf-client-connection-ip": "198.51.100.50", "x-forwarded-for": "198.51.100.7, 10.0.0.2" });
    expect(headers["x-tp-client-ip"]).toBe("203.0.113.9");
  });

  it("does not fall back to a request header when there is no request context", async () => {
    vi.stubEnv("SSR_SHARED_SECRET", SECRET);
    const { headers } = await sent({ "x-nf-client-connection-ip": "198.51.100.50", "x-forwarded-for": "198.51.100.7, 10.0.0.2" });
    expect(headers).toEqual({ cookie: "tp_session=abc", "x-forwarded-for": "198.51.100.7, 10.0.0.2" });
  });

  it.each(["", "   "])("does not vouch for the empty context address %j", async (ip) => {
    vi.stubEnv("SSR_SHARED_SECRET", SECRET);
    netlify.getContext.mockReturnValue({ ip });
    const { headers } = await sent({ "x-nf-client-connection-ip": "198.51.100.50" });
    expect(headers).toEqual({ cookie: "tp_session=abc" });
  });

  it("does not vouch for an x-forwarded-for entry, which a visitor can set", async () => {
    vi.stubEnv("SSR_SHARED_SECRET", SECRET);
    const { headers } = await sent({ "x-forwarded-for": "198.51.100.7, 10.0.0.2" });
    expect(headers).toEqual({ cookie: "tp_session=abc", "x-forwarded-for": "198.51.100.7, 10.0.0.2" });
  });

  it("does not vouch for a visitor whose address it does not know", async () => {
    vi.stubEnv("SSR_SHARED_SECRET", SECRET);
    const { headers } = await sent({});
    expect(headers).toEqual({ cookie: "tp_session=abc" });
  });

  it("sends neither header without the secret", async () => {
    vi.stubEnv("SSR_SHARED_SECRET", "");
    netlify.getContext.mockReturnValue({ ip: "203.0.113.9" });
    const { headers } = await sent({ "x-nf-client-connection-ip": "203.0.113.9", "x-forwarded-for": "198.51.100.7" });
    expect(headers).toEqual({ cookie: "tp_session=abc", "x-forwarded-for": "198.51.100.7" });
  });

  it("keeps using API_ORIGIN when the browser has an origin of its own", async () => {
    vi.stubEnv("API_ORIGIN", "http://10.0.0.5:4000");
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    expect((await sent({})).url).toBe("http://10.0.0.5:4000/api/me");
  });
});
