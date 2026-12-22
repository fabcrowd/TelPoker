import { describe, expect, it } from "vitest";
import { MAX_HAND_GAP_SECONDS, loadConfig } from "../../src/config";
import { potViews } from "../../src/table/handView";

describe("potViews", () => {
  it("maps positions to seats and leaves out a pot that rake emptied", () => {
    const pots = [
      { amount: 0n, winners: [{ pos: 0, amount: 0n }] },
      { amount: 90n, winners: [{ pos: 1, amount: 45n }, { pos: 2, amount: 45n }] },
    ];
    expect(potViews(pots, [3, 5, 7])).toEqual([{ amount: "90", winners: [{ seat: 5, amount: "45" }, { seat: 7, amount: "45" }] }]);
  });

  it("keeps an ordinary main and side pot in order", () => {
    const pots = [
      { amount: 30n, winners: [{ pos: 0, amount: 30n }] },
      { amount: 20n, winners: [{ pos: 1, amount: 20n }] },
    ];
    expect(potViews(pots, [1, 2]).map((p) => p.amount)).toEqual(["30", "20"]);
  });
});

describe("TABLE_HAND_GAP_SECONDS", () => {
  const env = {
    DATABASE_URL: "pglite:memory",
    WEB_ORIGIN: "http://localhost:3000",
    TELCOIN_NETWORK: "adiri",
    TABLE_IDS: "1",
    RELAYER_PRIVATE_KEY: `0x${"11".repeat(32)}`,
    HAND_LEDGER_ADDRESS: "0x00000000000000000000000000000000000000a1",
    PLAYER_VAULT_ADDRESS: "0x00000000000000000000000000000000000000a2",
    COMPLIANCE_REGISTRY_ADDRESS: "0x00000000000000000000000000000000000000a3",
  };

  it("defaults to 4 seconds, reads a value, and accepts the cap", () => {
    expect(loadConfig(env).table?.loop.handGapMs).toBe(4_000);
    expect(loadConfig({ ...env, TABLE_HAND_GAP_SECONDS: "0.5" }).table?.loop.handGapMs).toBe(500);
    expect(loadConfig({ ...env, TABLE_HAND_GAP_SECONDS: String(MAX_HAND_GAP_SECONDS) }).table?.loop.handGapMs).toBe(60_000);
  });

  it("refuses a value above the cap, naming the key", () => {
    expect(() => loadConfig({ ...env, TABLE_HAND_GAP_SECONDS: "61" })).toThrow("TABLE_HAND_GAP_SECONDS");
    expect(() => loadConfig({ ...env, TABLE_HAND_GAP_SECONDS: "99999999" })).toThrow("at most 60");
  });
});
