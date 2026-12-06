#!/usr/bin/env node
// Writes firebase.dev.json (git-ignored) for `pnpm dev`: firebase.json plus the local emulators (Firestore, Auth,
// Functions) in each Hosting site's CSP connect-src, so pages served by the Hosting emulator can reach them.
// Production CSP stays clean.
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../../", import.meta.url); // repo root, whatever the cwd
const config = JSON.parse(readFileSync(new URL("firebase.json", root), "utf8"));
const extra = ["firestore", "auth", "functions"]
  .map((name) => config.emulators[name])
  .flatMap(({ host, port }) => [`http://${host}:${port}`, `http://localhost:${port}`])
  .join(" ");

const sites = Array.isArray(config.hosting) ? config.hosting : [config.hosting];
for (const site of sites) {
  let patched = false;
  for (const rule of site.headers ?? []) {
    for (const h of rule.headers) {
      if (h.key !== "Content-Security-Policy") continue;
      h.value = h.value.replace(/connect-src ([^;]*)/, (_, v) => `connect-src ${v} ${extra}`);
      patched = true;
    }
  }
  if (!patched) throw new Error(`No Content-Security-Policy header for hosting ${site.target ?? site.public}`);
}

writeFileSync(new URL("firebase.dev.json", root), JSON.stringify(config, null, 2) + "\n");
