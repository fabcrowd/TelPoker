import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "./api";
import { loadTables } from "./lobby/load";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function stubFetch(): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async () => new Response(JSON.stringify({ success: true, data: [] })));
  vi.stubGlobal("fetch", fn);
  return fn;
}
const firstCall = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls[0] as unknown as [string, RequestInit];

describe("browser calls with NEXT_PUBLIC_API_ORIGIN set", () => {
  it("go to that origin and carry the session cookie", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    const fetchMock = stubFetch();
    await loadTables();
    const [url, init] = firstCall(fetchMock);
    expect(url).toBe("https://api.example/api/tables");
    expect(init.credentials).toBe("include");
  });

  it("leave a caller's own base URL alone (server components use API_ORIGIN)", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    const fetchMock = stubFetch();
    await apiRequest("/api/me", { baseUrl: "http://10.0.0.5:4000" });
    expect(firstCall(fetchMock)[0]).toBe("http://10.0.0.5:4000/api/me");
  });
});

describe("browser calls with it unset", () => {
  it("stay on the page's own origin, as before", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "");
    const fetchMock = stubFetch();
    await loadTables();
    const [url, init] = firstCall(fetchMock);
    expect(url).toBe("/api/tables");
    expect(init.credentials).toBe("same-origin");
  });
});

/** Every non-test source file of the app, as [path, text]. */
function sources(dir = resolve(process.cwd(), "src")): [string, string][] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry): [string, string][] => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) return [];
    return [[path.replaceAll("\\", "/").split("/src/")[1] ?? path, readFileSync(path, "utf8")]];
  });
}

describe("one way to the API, and no way for the secret into the browser", () => {
  it("calls fetch only in lib/api.ts and in the chain's JSON-RPC reader", () => {
    const callers = sources().filter(([, text]) => /\bfetch(er)?\(/.test(text)).map(([path]) => path);
    expect(callers.sort()).toEqual(["lib/api.ts", "lib/table/readClient.ts"]);
  });

  it("reads SSR_SHARED_SECRET only in a module the browser bundle refuses, and in the proxy, which no module imports", () => {
    const readers = sources().filter(([, text]) => text.includes("SSR_SHARED_SECRET"));
    expect(readers.map(([path]) => path).sort()).toEqual(["lib/server-api.ts", "proxy.ts"]);
    expect(readers.find(([path]) => path === "lib/server-api.ts")?.[1]).toMatch(/^import "server-only";/);
    // Next.js runs proxy.ts by its file name, on the server only. An import of it would be the one way into a browser bundle.
    expect(sources().filter(([, text]) => /from\s+"[^"]*\/proxy"/.test(text)).map(([path]) => path)).toEqual([]);
  });

  it("never gives the secret a NEXT_PUBLIC name", () => {
    expect(sources().filter(([, text]) => /NEXT_PUBLIC_\w*SECRET/.test(text))).toEqual([]);
  });
});
