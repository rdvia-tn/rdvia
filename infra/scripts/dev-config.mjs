#!/usr/bin/env node
// Writes firebase.dev.json (git-ignored) for `npm run dev`: firebase.json plus the local Firestore emulator
// in the CSP connect-src, so the page served by the Hosting emulator can write to it. Production CSP stays clean.
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../../", import.meta.url); // repo root, whatever the cwd
const config = JSON.parse(readFileSync(new URL("firebase.json", root), "utf8"));
const { host, port } = config.emulators.firestore;
const extra = `http://${host}:${port} http://localhost:${port}`;

let patched = false;
for (const rule of config.hosting.headers) {
  for (const h of rule.headers) {
    if (h.key !== "Content-Security-Policy") continue;
    h.value = h.value.replace(/connect-src ([^;]*)/, (_, v) => `connect-src ${v} ${extra}`);
    patched = true;
  }
}
if (!patched) throw new Error("No Content-Security-Policy header found in firebase.json");

writeFileSync(new URL("firebase.dev.json", root), JSON.stringify(config, null, 2) + "\n");
