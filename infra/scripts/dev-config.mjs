#!/usr/bin/env node
// Writes firebase.dev.json (git-ignored) for `pnpm dev`: firebase.json plus the local emulators (Firestore, Auth,
// Functions) in the connect-src of each Content-Security-Policy (the landing page's and the app's, ADR-0018), so
// pages served by the Hosting emulator can reach them, and the Auth emulator's helper iframe for Google sign-in in
// frame-src (ADR-0017). Production CSP stays clean.
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../../", import.meta.url); // repo root, whatever the cwd
const config = JSON.parse(readFileSync(new URL("firebase.json", root), "utf8"));
const extra = ["firestore", "auth", "functions"]
  .map((name) => config.emulators[name])
  .flatMap(({ host, port }) => [`http://${host}:${port}`, `http://localhost:${port}`])
  .join(" ");
const authFrames = [config.emulators.auth.host, "localhost"]
  .map((host) => `http://${host}:${config.emulators.auth.port}/emulator/auth/`)
  .join(" ");

// The old dashboard address only redirects to production (ADR-0018): the emulators leave it out.
const sites = (Array.isArray(config.hosting) ? config.hosting : [config.hosting]).filter(
  (site) => site.target !== "dashboard-redirect",
);
config.hosting = sites;
for (const site of sites) {
  let patched = false;
  for (const rule of site.headers ?? []) {
    for (const h of rule.headers) {
      if (h.key !== "Content-Security-Policy") continue;
      h.value = h.value
        .replace(/connect-src ([^;]*)/, (_, v) => `connect-src ${v} ${extra}`)
        .replace(/frame-src ([^;]*)/, (_, v) => `frame-src ${v} ${authFrames}`);
      patched = true;
    }
  }
  if (!patched) throw new Error(`No Content-Security-Policy header for hosting ${site.target ?? site.public}`);
}

writeFileSync(new URL("firebase.dev.json", root), JSON.stringify(config, null, 2) + "\n");
