import { defineConfig } from "vitest/config";

// Runs inside `firebase emulators:exec --only firestore,storage,auth` (see package.json). Files share one emulator and clear
// it between tests, so they run one at a time.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.mjs"],
    fileParallelism: false,
    testTimeout: 15_000,
    // firebase-admin (platform-admin.test.mjs) asks google-auth-library for default credentials even against the
    // emulator; off GCP that probes the GCE metadata server (up to 3 s per host, and a MetadataLookupWarning when it
    // fails). "none" skips the probe.
    env: { METADATA_SERVER_DETECTION: "none" },
  },
});
