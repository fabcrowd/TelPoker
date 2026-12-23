// The bot process's own env: parsed at start, and no error message ever holds a key.
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { BotEnvError, parseBotEnv } from "../../src/bot/env";

const A = generatePrivateKey();
const B = generatePrivateKey();
const C = generatePrivateKey();
const base = {
  HOUSE_BOT_KEYS: `1:${A},${B};2:${C}`,
  TELCOIN_NETWORK: "adiri",
  HAND_LEDGER_ADDRESS: "0x00000000000000000000000000000000000000a1",
  PLAYER_VAULT_ADDRESS: "0x00000000000000000000000000000000000000a2",
  BOT_API_ORIGIN: "https://api.telcoinpoker.com",
  BOT_WEB_ORIGIN: "https://telcoinpoker.com/",
};

function errorOf(env: Record<string, string | undefined>): BotEnvError {
  try {
    parseBotEnv(env);
  } catch (error) {
    if (error instanceof BotEnvError) return error;
    throw error;
  }
  throw new Error("accepted");
}

describe("bot env", () => {
  it("lists the bots per table and takes the chain from the preset", () => {
    const env = parseBotEnv(base);
    expect(env.bots).toEqual([{ table: 1, key: A }, { table: 1, key: B }, { table: 2, key: C }]);
    expect(env.network.chainId).toBe(2017);
    expect(env.rpcUrl).toBe("https://rpc.adiri.tel");
    expect([env.apiOrigin, env.webOrigin]).toEqual(["https://api.telcoinpoker.com", "https://telcoinpoker.com"]);
    expect(parseBotEnv({ ...base, TABLE_RPC_URL: "http://127.0.0.1:8545" }).rpcUrl).toBe("http://127.0.0.1:8545");
  });

  it("leaves an empty table after 30 s unless BOT_IDLE_LEAVE_SECONDS says otherwise", () => {
    expect(parseBotEnv(base).idleLeaveMs).toBe(30_000);
    expect(parseBotEnv({ ...base, BOT_IDLE_LEAVE_SECONDS: "5" }).idleLeaveMs).toBe(5_000);
    for (const bad of ["0", "-1", "1.5", "soon"]) expect(errorOf({ ...base, BOT_IDLE_LEAVE_SECONDS: bad }).message).toContain("BOT_IDLE_LEAVE_SECONDS");
  });

  it.each([
    "HOUSE_BOT_KEYS", "TELCOIN_NETWORK", "HAND_LEDGER_ADDRESS", "PLAYER_VAULT_ADDRESS", "BOT_API_ORIGIN", "BOT_WEB_ORIGIN",
  ])("needs %s", (key) => {
    expect(errorOf({ ...base, [key]: "" }).message).toContain(key);
  });

  it.each([
    ["no table id", A],
    ["a key where the table id belongs", `${A}:${B}`],
    ["a table id of zero", `0:${A}`],
    ["a short key", `1:${A.slice(0, 40)}`],
    ["a key without 0x", `1:${A.slice(2)}`],
    ["a zero key", `1:0x${"00".repeat(32)}`],
    ["a key twice", `1:${A};2:${A}`],
    ["a stray colon", `1:${A}:${B}`],
    ["no key", "1:"],
  ])("refuses %s without printing a key", (_name, value) => {
    const { message } = errorOf({ ...base, HOUSE_BOT_KEYS: value });
    expect(message).toContain("HOUSE_BOT_KEYS");
    for (const key of [A, B]) expect(message.toLowerCase()).not.toContain(key.slice(2, 20));
  });

  it("never prints a key that was pasted into another value", () => {
    for (const name of ["TELCOIN_NETWORK", "HAND_LEDGER_ADDRESS", "PLAYER_VAULT_ADDRESS", "BOT_API_ORIGIN", "BOT_WEB_ORIGIN", "TABLE_RPC_URL"]) {
      expect(errorOf({ ...base, [name]: A }).message, name).not.toContain(A.slice(2, 20));
    }
    expect(privateKeyToAccount(A).address).toMatch(/^0x/);
  });

  it.each([
    ["TELCOIN_NETWORK", "mainnet"],
    ["BOT_API_ORIGIN", "https://api.telcoinpoker.com/api"],
    ["BOT_WEB_ORIGIN", "telcoinpoker.com"],
    ["HAND_LEDGER_ADDRESS", "0x12"],
    ["TABLE_RPC_URL", "ftp://x"],
  ])("refuses %s=%s", (key, value) => {
    expect(errorOf({ ...base, [key]: value }).message).toContain(key);
  });
});
