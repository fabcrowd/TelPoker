import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "./api";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(body: unknown, status = 200) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("apiRequest", () => {
  it("unwraps data and meta from a success envelope", async () => {
    const fetchMock = stubFetch({ success: true, data: { a: 1 }, meta: { sampleData: true } });
    const result = await apiRequest<{ a: number }>("/api/x", { method: "POST", body: { q: 1 } });
    expect(result).toEqual({ data: { a: 1 }, meta: { sampleData: true } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/x");
    expect(init.body).toBe('{"q":1}');
  });

  it("throws a typed ApiError on a failure envelope", async () => {
    stubFetch({ success: false, error: { code: "USERNAME_TAKEN", message: "Taken." } }, 409);
    const error = await apiRequest("/api/me/profile").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: "USERNAME_TAKEN", message: "Taken.", status: 409 });
  });

  it("throws ApiError when the network fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("down"); }));
    await expect(apiRequest("/api/x")).rejects.toMatchObject({ code: "NETWORK", status: 0 });
  });

  it("gives up on a server that accepts the request and never answers, when a time limit is set", async () => {
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    })));
    await expect(apiRequest("/api/x", { timeoutMs: 30 })).rejects.toMatchObject({ code: "NETWORK", status: 0 });
  });

  it("sets no time limit unless asked", async () => {
    const fetchMock = stubFetch({ success: true, data: 1 });
    await apiRequest("/api/x");
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].signal).toBeUndefined();
  });
});
