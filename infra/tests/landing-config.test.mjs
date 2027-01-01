import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configureLanding } from "../scripts/landing-config.mjs";

// The real page, so a change to its config that the script no longer recognises fails here and not in a deploy.
const landing = fileURLToPath(new URL("../../apps/landing", import.meta.url));
const files = ["firebase-config.js", "script.js", "index.html", "firebase-client.js"];
const staging = { projectId: "rdvia-staging", apiKey: "staging-key", appId: "1:42:web:abc123", siteKey: "site-key" };
const PRODUCTION = /rdvia-b824f|764247795642|G-BFF86Z2Q9R/;

let dir;
const read = (name) => readFileSync(join(dir, name), "utf8");
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "landing-"));
  for (const name of files) copyFileSync(join(landing, name), join(dir, name));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("configureLanding", () => {
  it("leaves production's page exactly as committed", () => {
    expect(configureLanding({ dir, projectId: "rdvia-b824f" })).toBe(false);
    for (const name of files) expect(read(name)).toBe(readFileSync(join(landing, name), "utf8"));
  });

  it("points the page at another project and turns analytics off", async () => {
    expect(read("firebase-config.js")).toMatch(PRODUCTION);
    expect(configureLanding({ dir, ...staging })).toBe(true);

    const source = read("firebase-config.js").replaceAll("location.", "globalThis.fakeLocation.");
    globalThis.fakeLocation = { hostname: "rdvia-staging.web.app", search: "" };
    const config = await import(`data:text/javascript,${encodeURIComponent(source)}`);
    expect(config.firebaseConfig).toEqual({
      apiKey: "staging-key",
      authDomain: "rdvia-staging.firebaseapp.com",
      projectId: "rdvia-staging",
      storageBucket: "rdvia-staging.firebasestorage.app",
      messagingSenderId: "42",
      appId: "1:42:web:abc123",
    });
    expect(config.RECAPTCHA_ENTERPRISE_SITE_KEY).toBe("site-key");
    expect(config.EMULATOR.projectId).toBe("demo-rdvia");
    expect(config.firebaseEnabled).toBe(true);
    expect(read("script.js")).toContain('const GA_ID = "";');
    for (const name of files) expect(read(name), name).not.toMatch(PRODUCTION);
  });

  it("turns App Check off when there is no key, never keeps production's", () => {
    configureLanding({ dir, ...staging, siteKey: undefined });
    expect(read("firebase-config.js")).toContain('RECAPTCHA_ENTERPRISE_SITE_KEY = "";');
  });

  it("refuses missing or malformed values without touching the files", () => {
    const before = read("firebase-config.js");
    expect(() => configureLanding({ dir, ...staging, projectId: "" })).toThrow(/PROJECT_ID/);
    expect(() => configureLanding({ dir, ...staging, apiKey: "" })).toThrow(/API_KEY/);
    expect(() => configureLanding({ dir, ...staging, appId: "1:x:web:1" })).toThrow(/APP_ID/);
    expect(read("firebase-config.js")).toBe(before);
  });

  it("fails when another file still names the previous project", () => {
    writeFileSync(join(dir, "index.html"), '<link rel="canonical" href="https://rdvia-b824f.web.app/">');
    expect(() => configureLanding({ dir, ...staging })).toThrow(/index\.html still contains rdvia-b824f/);
  });

  it("fails when the page no longer has the line it must change", () => {
    writeFileSync(join(dir, "script.js"), 'let analytics = "G-BFF86Z2Q9R";\n');
    expect(() => configureLanding({ dir, ...staging })).toThrow(/GA_ID/);
  });
});
