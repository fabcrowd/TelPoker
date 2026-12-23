import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function rewrites(publicOrigin: string): Promise<unknown> {
  vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", publicOrigin);
  vi.stubEnv("API_ORIGIN", "https://api.example");
  vi.resetModules();
  return (await import("../../next.config")).default.rewrites?.();
}

it("forwards only the operator's dashboard to the API host on the hosted site", async () => {
  expect(await rewrites("https://api.example")).toEqual([{ source: "/admin/:path*", destination: "https://api.example/admin/:path*" }]);
});

it("forwards only the API in same-origin mode", async () => {
  expect(await rewrites("")).toEqual([{ source: "/api/:path*", destination: "https://api.example/api/:path*" }]);
});
