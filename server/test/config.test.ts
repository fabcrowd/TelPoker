import { describe, expect, it } from "vitest";
import { loadConfig, ServerConfigError } from "../src/config";

const base = { DATABASE_URL: "pglite:memory", WEB_ORIGIN: "http://localhost:3000", TELCOIN_NETWORK: "mainnet" };

function keyOf(env: Record<string, string | undefined>): string | undefined {
  try {
    loadConfig(env);
  } catch (error) {
    return error instanceof ServerConfigError ? error.key : "other";
  }
  return undefined;
}

describe("TRUSTED_PROXIES", () => {
  it("defaults to the loopback addresses outside production", () => {
    expect(loadConfig(base).trustedProxies).toEqual(["127.0.0.1", "::1"]);
    expect(loadConfig({ ...base, TRUSTED_PROXIES: "" }).trustedProxies).toEqual(["127.0.0.1", "::1"]);
  });

  it("treats an unset NODE_ENV as development, so loopback is the default", () => {
    expect(loadConfig(base).nodeEnv).toBe("development");
  });

  it("parses a comma-separated list of IPs and CIDRs", () => {
    const config = loadConfig({ ...base, TRUSTED_PROXIES: " 10.0.0.1 , 192.168.0.0/16,2001:db8::/32 " });
    expect(config.trustedProxies).toEqual(["10.0.0.1", "192.168.0.0/16", "2001:db8::/32"]);
  });

  it("refuses entries that are not an IP or a CIDR", () => {
    for (const bad of ["not-an-ip", "10.0.0.1/33", "10.0.0.1/", "true", "10.0.0.1,,", "::1/129", "10.0.0.256"]) {
      expect(keyOf({ ...base, TRUSTED_PROXIES: bad }), bad).toBe("TRUSTED_PROXIES");
    }
  });

  it("fails fast in production when unset or empty", () => {
    const prod = { ...base, NODE_ENV: "production", DATABASE_URL: "postgres://u:p@localhost:5432/db" };
    expect(keyOf(prod)).toBe("TRUSTED_PROXIES");
    expect(keyOf({ ...prod, TRUSTED_PROXIES: "" })).toBe("TRUSTED_PROXIES");
    expect(keyOf({ ...prod, TRUSTED_PROXIES: "  " })).toBe("TRUSTED_PROXIES");
    expect(loadConfig({ ...prod, TRUSTED_PROXIES: "10.0.0.1" }).trustedProxies).toEqual(["10.0.0.1"]);
  });
});

describe("WEB_ORIGIN", () => {
  it("accepts a bare origin, with or without a trailing slash", () => {
    expect(loadConfig(base).webOrigin).toBe("http://localhost:3000");
    expect(loadConfig({ ...base, WEB_ORIGIN: "https://poker.example/" }).webOrigin).toBe("https://poker.example");
  });

  it("fails fast on a path, query, hash or credentials instead of trimming", () => {
    for (const bad of [
      "http://localhost:3000/app",
      "http://localhost:3000/?a=1",
      "http://localhost:3000?",
      "http://localhost:3000/#top",
      "http://user:pw@localhost:3000",
      "http://user@localhost:3000",
      "ftp://localhost:3000",
    ]) {
      expect(keyOf({ ...base, WEB_ORIGIN: bad }), bad).toBe("WEB_ORIGIN");
    }
  });
});
