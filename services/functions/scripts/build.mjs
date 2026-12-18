#!/usr/bin/env node
// Bundles the functions with esbuild into dist/index.js (workspace packages, zod and luxon inlined) and writes
// dist/package.json with only the runtime dependencies Cloud Build must install. firebase.json deploys dist/.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { context, build } from "esbuild";

const root = new URL("..", import.meta.url);
const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const external = Object.keys(pkg.dependencies); // firebase-admin, firebase-functions
// Cloud Build installs dist/package.json with npm, which can't resolve the `workspace:` protocol, and a dependency
// listed here is left out of the bundle. Workspace packages belong in devDependencies, where esbuild inlines them.
const fromWorkspace = Object.entries(pkg.dependencies).filter(([, version]) => version.startsWith("workspace:"));
if (fromWorkspace.length > 0) {
  console.error(
    `services/functions/package.json: move ${fromWorkspace.map(([name]) => name).join(", ")} from dependencies ` +
      `to devDependencies. Workspace packages are bundled; Cloud Build can't install "workspace:" versions.`,
  );
  process.exit(1);
}
const watch = process.argv.includes("--watch");

// Clean only for one-off builds: in watch mode the Functions emulator is reading dist/.
if (!watch) rmSync(new URL("dist", root), { recursive: true, force: true });
mkdirSync(new URL("dist", root), { recursive: true });
// The Functions emulator looks for node_modules/.bin/firebase-functions next to the source dir (dist/); with pnpm
// it is in services/functions/node_modules. Local link only: firebase.json excludes node_modules from deploys.
// On Windows a symlink needs admin rights or Developer Mode (EPERM otherwise): a directory junction needs neither.
if (!existsSync(new URL("dist/node_modules", root))) {
  if (process.platform === "win32")
    symlinkSync(fileURLToPath(new URL("node_modules", root)), new URL("dist/node_modules", root), "junction");
  else symlinkSync("../node_modules", new URL("dist/node_modules", root), "dir");
}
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

// Parameters and emulator secrets are read from the functions source dir (dist/): copy .env, .env.<project> and
// .env.local; for the emulator, .secret.local (git-ignored) or else the committed dev placeholders. firebase.json
// keeps .secret.local and .env.local out of deploys.
const fromRoot = (name) => new URL(name, root);
for (const name of readdirSync(root)) {
  if (/^\.env(\..+)?$/.test(name) && !name.endsWith(".example")) copyFileSync(fromRoot(name), fromRoot(`dist/${name}`));
}
const fallbacks = [
  [".secret.local", ".secret.local.example"],
  [".env.local", ".env.local.example"],
];
for (const [target, example] of fallbacks) {
  if (!existsSync(fromRoot(target))) copyFileSync(fromRoot(example), fromRoot(`dist/${target}`));
}

const options = {
  entryPoints: [fileURLToPath(new URL("src/index.ts", root))],
  outfile: fileURLToPath(new URL("dist/index.js", root)),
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
