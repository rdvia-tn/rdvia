import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["src/**/*.test.ts"] } },
      {
        // Runs inside `firebase emulators:exec` (Firestore + Auth); see the package `test` script.
        test: {
          name: "integration",
          include: ["test/**/*.test.ts"],
          fileParallelism: false,
          testTimeout: 20_000,
          globalSetup: ["test/warm-emulators.ts"],
          // firebase-admin's Firestore client asks google-auth-library for default credentials even against
          // the emulator; off GCP that probes the GCE metadata server once per test file (up to 3 s per host,
          // and a MetadataLookupWarning when it fails). "none" skips the probe.
          env: { METADATA_SERVER_DETECTION: "none" },
        },
      },
    ],
  },
});
