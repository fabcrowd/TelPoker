import { describe, expect, it } from "vitest";
import { loadConfig, ServerConfigError } from "../src/config";

const base = { DATABASE_URL: "pglite:memory", WEB_ORIGIN: "https://telcoinpoker.com", TELCOIN_NETWORK: "adiri" };
const prod = { ...base, NODE_ENV: "production", DATABASE_URL: "postgres://u:p@localhost:5432/db", TRUSTED_PROXIES: "172.20.0.2" };
const table = {
  TABLE_IDS: "1",
  HAND_LEDGER_ADDRESS: "0x00000000000000000000000000000000000000a1",
  PLAYER_VAULT_ADDRESS: "0x00000000000000000000000000000000000000a2",
  COMPLIANCE_REGISTRY_ADDRESS: "0x00000000000000000000000000000000000000a3",
  RELAYER_PRIVATE_KEY: `0x${"11".repeat(32)}`,
};
const WSS = "wss://api.telcoinpoker.com/ws";

function errorOf(env: Record<string, string | undefined>): ServerConfigError | undefined {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ServerConfigError) return error;
    throw error;
  }
  return undefined;
}

describe("COOKIE_DOMAIN", () => {
  it("is null when unset or empty", () => {
    expect(loadConfig(base).cookieDomain).toBeNull();
    expect(loadConfig({ ...base, COOKIE_DOMAIN: " " }).cookieDomain).toBeNull();
  });

  it("accepts the web host or a parent of it", () => {
    expect(loadConfig({ ...base, COOKIE_DOMAIN: "TelcoinPoker.com" }).cookieDomain).toBe("telcoinpoker.com");
    expect(loadConfig({ ...base, WEB_ORIGIN: "https://www.telcoinpoker.com", COOKIE_DOMAIN: "telcoinpoker.com" }).cookieDomain).toBe("telcoinpoker.com");
  });

  it("refuses anything else", () => {
    for (const bad of ["api.telcoinpoker.com", "poker.com", "com", ".telcoinpoker.com", "evil.example", "https://telcoinpoker.com", "telcoinpoker.com; Path=/x"]) {
      expect(errorOf({ ...base, COOKIE_DOMAIN: bad })?.key, bad).toBe("COOKIE_DOMAIN");
    }
    expect(errorOf({ ...base, WEB_ORIGIN: "http://10.0.0.1:3000", COOKIE_DOMAIN: "10.0.0.1" })?.key).toBe("COOKIE_DOMAIN");
  });
});

describe("SSR_SHARED_SECRET", () => {
  it("is optional and needs at least 32 characters", () => {
    expect(loadConfig(base).ssrSharedSecret).toBeNull();
    expect(loadConfig({ ...base, SSR_SHARED_SECRET: "" }).ssrSharedSecret).toBeNull();
    expect(loadConfig({ ...base, SSR_SHARED_SECRET: "k".repeat(32) }).ssrSharedSecret).toBe("k".repeat(32));
    for (const bad of ["k".repeat(31), `${"k".repeat(20)} ${"k".repeat(20)}`]) {
      const error = errorOf({ ...base, SSR_SHARED_SECRET: bad });
      expect(error?.key).toBe("SSR_SHARED_SECRET");
      expect(error?.message).not.toContain(bad);
    }
  });
});

describe("WebSocket caps", () => {
  it("default to 2000 in total and 20 per address", () => {
    expect(loadConfig(base).ws).toEqual({ maxConnections: 2000, maxConnectionsPerIp: 20 });
    expect(loadConfig({ ...base, WS_MAX_CONNECTIONS: "", WS_MAX_CONNECTIONS_PER_IP: "" }).ws).toEqual({ maxConnections: 2000, maxConnectionsPerIp: 20 });
  });

  it("take whole numbers from 1", () => {
    expect(loadConfig({ ...base, WS_MAX_CONNECTIONS: "50", WS_MAX_CONNECTIONS_PER_IP: "3" }).ws).toEqual({ maxConnections: 50, maxConnectionsPerIp: 3 });
    for (const key of ["WS_MAX_CONNECTIONS", "WS_MAX_CONNECTIONS_PER_IP"]) {
      for (const bad of ["0", "-1", "1.5", "many"]) expect(errorOf({ ...base, [key]: bad })?.key, `${key}=${bad}`).toBe(key);
    }
  });
});

describe("RELAYER_MIN_BALANCE_WEI", () => {
  it("defaults to 0.001 TEL and takes wei", () => {
    expect(loadConfig({ ...base, ...table }).table?.relayerMinBalanceWei).toBe(1_000_000_000_000_000n);
    expect(loadConfig({ ...base, ...table, RELAYER_MIN_BALANCE_WEI: "0" }).table?.relayerMinBalanceWei).toBe(0n);
    expect(loadConfig({ ...base, ...table, RELAYER_MIN_BALANCE_WEI: "25" }).table?.relayerMinBalanceWei).toBe(25n);
    for (const bad of ["-1", "0.5", "1e18", "lots"]) expect(errorOf({ ...base, ...table, RELAYER_MIN_BALANCE_WEI: bad })?.key, bad).toBe("RELAYER_MIN_BALANCE_WEI");
  });
});

describe("the table service off the testnet", () => {
  it("is refused on mainnet and allowed on Adiri", () => {
    const mainnet = { ...base, TELCOIN_NETWORK: "mainnet" };
    expect(errorOf(mainnet)).toBeUndefined();
    const error = errorOf({ ...mainnet, ...table });
    expect(error?.key).toBe("TELCOIN_NETWORK");
    expect(error?.message).toContain("testnet");
    expect(errorOf({ ...base, ...table })).toBeUndefined();
  });

  it("goes by the chain ID, not by the network's name", () => {
    expect(errorOf({ ...base, ...table, TELCOIN_CHAIN_ID: "731" })?.key).toBe("TELCOIN_NETWORK");
  });
});

describe("PUBLIC_WS_URL in production", () => {
  it("must be wss when WEB_ORIGIN is https", () => {
    expect(errorOf({ ...prod, ...table, PUBLIC_WS_URL: "ws://api.telcoinpoker.com/ws" })?.key).toBe("PUBLIC_WS_URL");
    expect(errorOf({ ...prod, PUBLIC_WS_URL: "ws://api.telcoinpoker.com/ws" })?.key).toBe("PUBLIC_WS_URL");
    expect(errorOf({ ...prod, ...table, PUBLIC_WS_URL: WSS })).toBeUndefined();
    expect(errorOf({ ...prod, ...table, WEB_ORIGIN: "http://localhost:3000", PUBLIC_WS_URL: "ws://localhost:4000/ws" })).toBeUndefined();
  });

  it("is required when the table service is on", () => {
    expect(errorOf({ ...prod, ...table })?.key).toBe("PUBLIC_WS_URL");
    expect(errorOf(prod)).toBeUndefined();
  });

  it("stays optional outside production", () => {
    expect(errorOf({ ...base, ...table })).toBeUndefined();
    expect(errorOf({ ...base, ...table, PUBLIC_WS_URL: "ws://localhost:4000/ws" })).toBeUndefined();
  });
});
