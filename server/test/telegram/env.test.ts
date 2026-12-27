import { describe, expect, it } from "vitest";
import { parseTelegramEnv } from "../../src/telegram/env";

const GOOD = { TELEGRAM_BOT_TOKEN: "123:abc", TELEGRAM_API_ORIGIN: "https://api.example/", TELEGRAM_WEB_ORIGIN: "https://site.example", TELCOIN_NETWORK: "adiri" };

describe("settings", () => {
  it("reads the required values, with the rest off", () => {
    expect(parseTelegramEnv(GOOD)).toMatchObject({ token: "123:abc", apiOrigin: "https://api.example", webOrigin: "https://site.example", groupId: null, adminChatId: null, allowedHosts: [], network: { chainId: 2017 } });
  });

  it("switches the table alerts on unless they are set to off", () => {
    expect(parseTelegramEnv(GOOD).tableAlerts).toBe(true);
    expect(parseTelegramEnv({ ...GOOD, TELEGRAM_TABLE_ALERTS: "on" }).tableAlerts).toBe(true);
    expect(parseTelegramEnv({ ...GOOD, TELEGRAM_TABLE_ALERTS: " off " }).tableAlerts).toBe(false);
  });

  it.each([
    ["TELEGRAM_POT_ALERTS", "potAlerts"],
    ["TELEGRAM_WEEKLY_LEADERBOARD", "weeklyLeaderboard"],
    ["TELEGRAM_DAILY_RECAP", "dailyRecap"],
    ["TELEGRAM_EVENTS", "events"],
    ["TELEGRAM_LIVE_UPDATES", "liveUpdates"],
  ] as const)("switches %s on unless it is set to off", (key, field) => {
    expect(parseTelegramEnv(GOOD)[field]).toBe(true);
    expect(parseTelegramEnv({ ...GOOD, [key]: "on" })[field]).toBe(true);
    expect(parseTelegramEnv({ ...GOOD, [key]: " off " })[field]).toBe(false);
  });

  it("reads the optional values", () => {
    const env = parseTelegramEnv({ ...GOOD, TELEGRAM_GROUP_ID: "-1001", TELEGRAM_ADMIN_CHAT_ID: " -1002 ", TELEGRAM_ALLOWED_HOSTS: "Docs.example, github.com," });
    expect(env).toMatchObject({ groupId: -1001, adminChatId: -1002, allowedHosts: ["docs.example", "github.com"] });
  });

  it.each([
    ["TELEGRAM_BOT_TOKEN", ""],
    ["TELEGRAM_API_ORIGIN", "api.example"],
    ["TELEGRAM_WEB_ORIGIN", "https://site.example/path"],
    ["TELEGRAM_GROUP_ID", "secret-value"],
    ["TELEGRAM_ADMIN_CHAT_ID", "1.5"],
    ["TELEGRAM_ALLOWED_HOSTS", "https://secret-value"],
    ["TELCOIN_NETWORK", "mainnet"],
    ["TELCOIN_NETWORK", "secret-value"],
    ["TELCOIN_NETWORK", ""],
    ["TELEGRAM_TABLE_ALERTS", "secret-value"],
    ["TELEGRAM_POT_ALERTS", "secret-value"],
    ["TELEGRAM_WEEKLY_LEADERBOARD", "secret-value"],
    ["TELEGRAM_DAILY_RECAP", "secret-value"],
    ["TELEGRAM_EVENTS", "secret-value"],
    ["TELEGRAM_LIVE_UPDATES", "secret-value"],
  ])("names %s and never its value: %j", (key, value) => {
    let message = "";
    try {
      parseTelegramEnv({ ...GOOD, [key]: value });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(key);
    if (value !== "") expect(message).not.toContain(value);
  });
});
