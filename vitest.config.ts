import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 120_000,
    // Never let a developer's ANTHROPIC_LOG leak into test expectations; the
    // retention test sets it explicitly to prove debug logging can't leak payloads.
    env: { LESSUSAGE_ENV: "test" },
  },
});
