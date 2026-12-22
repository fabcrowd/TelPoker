import { defineConfig } from "vitest/config";

const LIVE_TIMEOUT_MS = 20 * 60_000;

// Live suites against Adiri (or an anvil fork of it). Started only by scripts/run-live.ts, which picks the files,
// sets the mode and fails the run on any skipped test. One file at a time, in order: the funded suite shares one nonce line.
export default defineConfig({
  test: {
    include: ["test/live/**/*.test.ts"],
    environment: "node",
    fileParallelism: false,
    sequence: { concurrent: false },
    // Real blocks are irregular (p95 81 s, max 367 s) and a test waits for many receipts in a row.
    testTimeout: LIVE_TIMEOUT_MS,
    hookTimeout: LIVE_TIMEOUT_MS,
    // After the first failure nothing else runs, so no later test keeps spending.
    bail: 1,
  },
});
