import { afterEach, describe, expect, it, vi } from "vitest";
import { browserApiOrigin, parseOrigin, siteOrigin } from "./origins";

afterEach(() => vi.unstubAllEnvs());

describe("parseOrigin", () => {
  it("takes a bare origin and drops a trailing slash", () => {
    expect(parseOrigin("X", "https://api.example")).toBe("https://api.example");
    expect(parseOrigin("X", " https://api.example/ ")).toBe("https://api.example");
    expect(parseOrigin("X", "http://localhost:4100")).toBe("http://localhost:4100");
  });

  it("is null when unset or empty", () => {
    expect(parseOrigin("X", undefined)).toBeNull();
    expect(parseOrigin("X", "  ")).toBeNull();
  });

  it("names the env value when it is not a bare http origin", () => {
    for (const bad of ["api.example", "https://api.example/api", "https://api.example?x=1", "wss://api.example", "https://u:p@api.example"]) {
      expect(() => parseOrigin("NEXT_PUBLIC_API_ORIGIN", bad), bad).toThrow(/NEXT_PUBLIC_API_ORIGIN/);
    }
  });
});

describe("the public origins", () => {
  it("read their env values", () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "https://api.example");
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "https://site.example");
    expect(browserApiOrigin()).toBe("https://api.example");
    expect(siteOrigin()).toBe("https://site.example");
  });

  it("are null when unset", () => {
    vi.stubEnv("NEXT_PUBLIC_API_ORIGIN", "");
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "");
    expect(browserApiOrigin()).toBeNull();
    expect(siteOrigin()).toBeNull();
  });
});
