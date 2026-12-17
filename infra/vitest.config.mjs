import { defineConfig } from "vitest/config";

// Runs inside `firebase emulators:exec --only firestore,storage,auth` (see package.json). Files share one emulator and clear
// it between tests, so they run one at a time.
export default defineConfig({
  test: { include: ["tests/**/*.test.mjs"], fileParallelism: false, testTimeout: 15_000 },
});
