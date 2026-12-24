import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const visitor = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ toString: () => "tp_session=abc" }), headers: async () => visitor.headers }));

import { visitorProof } from "./forward";
import { getMeIfKnown, serverApi } from "./server-api";

const SECRET = "test-secret-value";
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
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
  const ADDRESS = "203.0.113.9";
  const CHAIN = "198.51.100.7, 10.0.0.2";
  const proven = async (address: string, secret: string = SECRET): Promise<Record<string, string>> => ({
    "x-tp-visitor-address": address,
    "x-tp-visitor-proof": await visitorProof(secret, address),
  });

  it("sends the secret and the address the proxy proved", async () => {
    vi.stubEnv("SSR_SHARED_SECRET", SECRET);
    const { headers } = await sent({ ...(await proven(ADDRESS)), "x-forwarded-for": CHAIN });
    expect(headers).toMatchObject({ "x-tp-ssr-secret": SECRET, "x-tp-client-ip": ADDRESS, cookie: "tp_session=abc" });
  });

  it.each<[string, () => Promise<Record<string, string>>]>([
    ["no proof", async () => ({ "x-tp-visitor-address": ADDRESS })],
    ["a proof for another address", async () => ({ ...(await proven("198.51.100.50")), "x-tp-visitor-address": ADDRESS })],
    ["a proof made with another secret", () => proven(ADDRESS, "another-secret")],
    ["a proof of the wrong length", async () => ({ "x-tp-visitor-address": ADDRESS, "x-tp-visitor-proof": "abc" })],
    ["an empty address", () => proven("")],
    ["a blank address", () => proven("   ")],
  ])("does not vouch for an address with %s", async (_case, incoming) => {
    vi.stubEnv("SSR_SHARED_SECRET", SECRET);
    const { headers } = await sent(await incoming());
    expect(headers).toEqual({ cookie: "tp_session=abc" });
  });

  it("does not vouch for any other request header, and still forwards the chain", async () => {
    vi.stubEnv("SSR_SHARED_SECRET", SECRET);
    const { headers } = await sent({ "x-nf-client-connection-ip": "198.51.100.50", "x-forwarded-for": CHAIN });
    expect(headers).toEqual({ cookie: "tp_session=abc", "x-forwarded-for": CHAIN });
  });

  it("sends neither header without the secret, even with a valid proof", async () => {
    vi.stubEnv("SSR_SHARED_SECRET", "");
    const { headers } = await sent({ ...(await proven(ADDRESS)), "x-forwarded-for": "198.51.100.7" });
    expect(headers).toEqual({ cookie: "tp_session=abc", "x-forwarded-for": "198.51.100.7" });
  });

  it("keeps using API_ORIGIN when the browser has an origin of its own", async () => {
    vi.stubEnv("API_ORIGIN", "http://10.0.0.5:4000");
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    expect((await sent({})).url).toBe("http://10.0.0.5:4000/api/me");
  });
});

describe("getMeIfKnown", () => {
  const refuse = (code: string, status: number): void => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ success: false, error: { code, message: "no" } }), { status }));
  };

  it("gives the account the service names", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: { address: "0x1" } })));
    expect(await getMeIfKnown()).toEqual({ me: { address: "0x1" }, known: true });
  });

  it("knows that a signed-out visitor is signed out", async () => {
    refuse("UNAUTHENTICATED", 401);
    expect(await getMeIfKnown()).toEqual({ me: null, known: true });
  });

  it.each([["RATE_LIMITED", 429], ["INTERNAL", 500]])("does not know after %s", async (code, status) => {
    refuse(code, status);
    expect(await getMeIfKnown()).toEqual({ me: null, known: false });
  });

  it("does not know when the service cannot be reached", async () => {
    fetchMock.mockRejectedValue(new Error("down"));
    expect(await getMeIfKnown()).toEqual({ me: null, known: false });
  });
});
