import { playerVaultAbi } from "@telcoinpoker/shared";
import { encodeFunctionResult } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIG, VAULT } from "../table/fixtures";
import { networkForChain } from "../table/readClient";
import { lobbyTable } from "./fixtures";
import { loadBalances, loadTables } from "./load";

const OWNER = "0x00000000000000000000000000000000000000d4" as const;
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("loadTables", () => {
  it("returns the server's tables", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ success: true, data: [lobbyTable(1, 2)] })));
    expect((await loadTables()).map((t) => t.id)).toEqual([1]);
  });

  it("reads a server without the table service (404) as no tables, and any other failure as a failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ success: false, error: { code: "NOT_FOUND", message: "Not found." } }, 404)));
    expect(await loadTables()).toEqual([]);
    vi.stubGlobal("fetch", vi.fn(async () => json({ success: false, error: { code: "INTERNAL", message: "x" } }, 500)));
    await expect(loadTables()).rejects.toThrow();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    await expect(loadTables()).rejects.toThrow();
  });

  it("reads a 404 page that is not the API's own answer (a proxy during a deploy) as a failure, not as no tables", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Not Found</html>", { status: 404, headers: { "content-type": "text/html" } })));
    await expect(loadTables()).rejects.toThrow();
  });
});

describe("loadBalances", () => {
  const rpcUrl = networkForChain(CONFIG.chainId)?.rpcUrls[0];

  function chain(vaultAnswer: string) {
    const calls: { method: string; params: unknown[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/table/config") return json({ success: true, data: CONFIG });
        expect(url).toBe(rpcUrl);
        const batch = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] }[];
        calls.push(...batch);
        return json(batch.map((c) => ({ id: c.id, result: c.method === "eth_getBalance" ? "0x5" : vaultAnswer })));
      }),
    );
    return calls;
  }

  it("reads both balances through the preset's public endpoint and the configured vault", async () => {
    const calls = chain(encodeFunctionResult({ abi: playerVaultAbi, functionName: "lobbyBalance", result: 9n }));
    expect(await loadBalances(OWNER)).toEqual({ lobby: 9n, wallet: 5n });
    expect(calls.map((c) => c.method).sort()).toEqual(["eth_call", "eth_getBalance"]);
    expect(calls.find((c) => c.method === "eth_call")?.params[0]).toMatchObject({ to: VAULT });
  });

  it("gives neither balance when the endpoint does not hold the vault (a local fork)", async () => {
    chain("0x");
    await expect(loadBalances(OWNER)).rejects.toThrow();
  });
});
