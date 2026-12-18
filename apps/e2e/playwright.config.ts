import { defineConfig, devices } from "@playwright/test";

const CI = Boolean(process.env.CI);

/** The dashboard is served under /app/ (ADR-0018). The trailing slash lets pages be opened with relative paths. */
const BASE_URL = (process.env.E2E_BASE_URL ?? "http://127.0.0.1:5173/app/").replace(/\/?$/, "/");

/**
 * Smoke suite for the dashboard against the local emulators.
 *
 * It starts `pnpm dev` (emulators, functions watcher, dashboard and the mock WhatsApp/Flouci/push servers) unless the
 * stack is already running on this machine. Set E2E_CHANNEL=chrome to use the installed Chrome instead of the
 * Playwright Chromium. Traces are off: run with `--trace on` to debug a failure.
 */
export default defineConfig({
  testDir: "./tests",
  globalSetup: "./tests/global-setup.ts",
  // One stack, one business created per run: the flows build on each other.
  fullyParallel: false,
  workers: 1,
  retries: CI ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: BASE_URL,
    locale: "en-US",
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], ...(process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {}) },
    },
  ],
  webServer: {
    command: "pnpm dev",
    cwd: "../..",
    url: BASE_URL,
    reuseExistingServer: !CI,
    timeout: 300_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
