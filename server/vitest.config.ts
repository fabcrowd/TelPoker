import { defineConfig } from "vitest/config";

/** A test that starts an in-memory database cold can pass vitest's 5 s on a loaded machine. */
const TEST_TIMEOUT_MS = 20_000;

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: TEST_TIMEOUT_MS,
    // Several files do that cold start in beforeEach.
    hookTimeout: TEST_TIMEOUT_MS,
  },
});
