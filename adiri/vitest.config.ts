import { defineConfig } from "vitest/config";

// Offline unit tests only. `npm run check` runs these and must need no network.
// The live suites in test/live run through scripts/run-live.ts with vitest.live.config.ts.
export default defineConfig({
  test: {
    include: ["test/unit/**/*.test.ts"],
    environment: "node",
  },
});
