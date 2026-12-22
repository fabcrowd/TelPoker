import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ toString: () => "" }), headers: async () => new Headers() }));

import { getTableChainId } from "./network";

afterEach(() => vi.unstubAllGlobals());

function answer(body: unknown, status = 200): void {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
}

describe("getTableChainId", () => {
  it("reads the chain from the table service's config", async () => {
    answer({ success: true, data: { chainId: 2017 } });
    expect(await getTableChainId()).toBe(2017);
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toMatch(/\/api\/table\/config$/);
  });

  it("is null when the table service is off", async () => {
    answer({ success: false, error: { code: "NOT_FOUND", message: "Not found." } }, 404);
    expect(await getTableChainId()).toBeNull();
  });

  it("is null when the server is unreachable or its answer has no chain", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("down"); }));
    expect(await getTableChainId()).toBeNull();
    answer({ success: true, data: {} });
    expect(await getTableChainId()).toBeNull();
  });
});
