#!/usr/bin/env node
// Bundles the functions with esbuild into dist/index.js (workspace packages, zod and luxon inlined) and writes
// dist/package.json with only the runtime dependencies Cloud Build must install. firebase.json deploys dist/.
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { context, build } from "esbuild";

const root = new URL("..", import.meta.url);
const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const external = Object.keys(pkg.dependencies); // firebase-admin, firebase-functions
const watch = process.argv.includes("--watch");

// Clean only for one-off builds: in watch mode the Functions emulator is reading dist/.
if (!watch) rmSync(new URL("dist", root), { recursive: true, force: true });
mkdirSync(new URL("dist", root), { recursive: true });
// The Functions emulator looks for node_modules/.bin/firebase-functions next to the source dir (dist/); with pnpm
// it is in services/functions/node_modules. Local link only: firebase.json excludes node_modules from deploys.
if (!existsSync(new URL("dist/node_modules", root)))
  symlinkSync("../node_modules", new URL("dist/node_modules", root), "dir");
writeFileSync(
  new URL("dist/package.json", root),
  JSON.stringify(
    {
      name: "rdvia-functions",
      private: true,
      type: "module",
      main: "index.js",
      engines: { node: pkg.engines.node },
      dependencies: pkg.dependencies,
    },
    null,
    2,
  ) + "\n",
);

const options = {
  entryPoints: [new URL("src/index.ts", root).pathname],
  outfile: new URL("dist/index.js", root).pathname,
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: true,
  external,
  logLevel: "info",
  legalComments: "linked",
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
