import { defineConfig } from "@playwright/test";
import { API_ORIGIN, SERVER_PORT, WEB_ORIGIN, WEB_PORT } from "./e2e/ports";

const FIVE_MINUTES_MS = 5 * 60 * 1000;

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  outputDir: "./test-results",
  use: {
    baseURL: WEB_ORIGIN,
    channel: "chrome",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "npm run e2e:start -w @telcoinpoker/server",
      cwd: "..",
      url: `${API_ORIGIN}/api/leaderboard`,
      reuseExistingServer: false,
      timeout: FIVE_MINUTES_MS,
      env: {
        PORT: String(SERVER_PORT),
        WEB_ORIGIN,
        DATABASE_URL: "pglite:memory",
        TELCOIN_NETWORK: "mainnet",
        NODE_ENV: "test",
      },
    },
    {
      // API_ORIGIN is read by next.config.ts at build time, so it must be set for the build as well.
      command: `npm run build && npx next start --port ${WEB_PORT}`,
      cwd: ".",
      url: `${WEB_ORIGIN}/leaderboard`,
      reuseExistingServer: false,
      timeout: 10 * 60 * 1000,
      env: { API_ORIGIN },
    },
  ],
});
