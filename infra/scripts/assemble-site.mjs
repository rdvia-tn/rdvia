#!/usr/bin/env node
// Puts the built owner app (apps/dashboard/dist) in apps/landing/app/, so the landing page's Hosting site serves it
// at /app/: one address for the whole product (ADR-0018). Run it after building the dashboard; the Hosting workflows
// do before each deploy. apps/landing/app/ is git-ignored: never edit it.
//   pnpm turbo run build --filter=@rdvia/dashboard && node infra/scripts/assemble-site.mjs
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Copies the app build `dist` to `target`, replacing what was there. Refuses a missing build, or one made for another
 * path than `base` (vite.config.ts `base`): its pages would load their scripts from the wrong place.
 * @param {{ dist: string, target: string, base?: string }} options
 */
export function assembleSite({ dist, target, base = "/app/" }) {
  const index = join(dist, "index.html");
  if (!existsSync(index)) throw new Error(`${index} is missing: build the dashboard first`);
  if (!readFileSync(index, "utf8").includes(`src="${base}assets/`)) {
    throw new Error(`${index} was not built for ${base} (base in apps/dashboard/vite.config.ts)`);
  }
  rmSync(target, { recursive: true, force: true });
  cpSync(dist, target, { recursive: true });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../../", import.meta.url)); // repo root, whatever the cwd
  const target = join(root, "apps", "landing", "app");
  try {
    assembleSite({ dist: join(root, "apps", "dashboard", "dist"), target });
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
  console.log(`App copied to ${target}: served at /app/ with the landing page.`);
}
