import { defineConfig } from "vitest/config";

export default defineConfig({
  // The editor extension's tests run against a stand-in for the VS Code API.
  resolve: { alias: { vscode: new URL("./tests/helpers/fake-vscode.ts", import.meta.url).pathname } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 120_000,
    // Never let a developer's ANTHROPIC_LOG leak into test expectations; the
    // retention test sets it explicitly to prove debug logging can't leak payloads.
    env: { LESSUSAGE_ENV: "test" },
  },
});
