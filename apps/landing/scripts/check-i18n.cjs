// Fails if any language is missing a key, or if index.html uses a key that doesn't exist.
const fs = require("fs");
const path = require("path");
global.window = {};
require("../i18n.js");
const I = window.I18N;
const langs = Object.keys(I);
let failed = false;
const fail = (msg) => { console.error("✗ " + msg); failed = true; };

const all = new Set(langs.flatMap((l) => Object.keys(I[l])));
for (const l of langs) for (const k of all) if (!(k in I[l])) fail(`${l}: missing key "${k}"`);

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const used = new Set([...html.matchAll(/data-i18n(?:-placeholder|-aria-label)?="(\w+)"/g)].map((m) => m[1]));
for (const k of used) for (const l of langs) if (!(k in I[l])) fail(`index.html uses "${k}", missing in ${l}`);

const bt = [...html.matchAll(/data-i18n-bt="(\w+)"/g)].map((m) => m[1]);
for (const k of bt) for (const l of langs) if (!(I[l].businessTypes && k in I[l].businessTypes)) fail(`businessTypes.${k} missing in ${l}`);

if (failed) process.exit(1);
console.log(`✓ i18n OK: ${langs.join("/")}, ${all.size} keys, ${used.size} used in index.html`);
