import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["src/**/*.test.ts"] } },
      {
        // Runs inside `firebase emulators:exec` (Firestore + Auth); see the package `test` script.
        test: { name: "integration", include: ["test/**/*.test.ts"], fileParallelism: false, testTimeout: 20_000 },
      },
    ],
  },
});
