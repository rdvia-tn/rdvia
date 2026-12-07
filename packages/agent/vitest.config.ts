import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // The Claude adapter is a thin SDK mapping covered by its own unit test with a fake client; evals hit the API.
      exclude: ["src/**/*.test.ts", "src/index.ts", "src/test-fixtures.ts"],
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
    },
  },
});
