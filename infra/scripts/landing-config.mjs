#!/usr/bin/env node
// Points the landing page at the project it is deployed to (ADR-0025). apps/landing/firebase-config.js is committed
// with the web config of one project, rdvia-b824f today: without this step the site of a second project would write its
// waitlist sign-ups, with phone numbers, to the first one's database, and count its visits in its analytics. deploy.yml
// and the PR previews run it after assemble-site.mjs. For the project already in the file it changes nothing. It edits the working copy
// only: never commit the result.
//   PROJECT_ID=… VITE_FIREBASE_API_KEY=… VITE_FIREBASE_APP_ID=… [VITE_APPCHECK_SITE_KEY=…] node infra/scripts/landing-config.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Replaces the one string literal that `pattern` captures after its first group; refuses a file it does not recognise. */
function replaceLiteral(text, pattern, value, what) {
  const matches = [...text.matchAll(new RegExp(pattern, "gm"))];
  if (matches.length !== 1) throw new Error(`landing page: expected one ${what}, found ${matches.length}`);
  return { previous: matches[0][2], text: text.replace(matches[0][0], () => matches[0][1] + JSON.stringify(value)) };
}

/**
 * @param {{ dir: string, projectId: string, apiKey: string, appId: string, siteKey?: string }} options
 *   `dir` is apps/landing; `siteKey` empty turns App Check off on the page.
 * @returns {boolean} whether the files were changed
 */
export function configureLanding({ dir, projectId, apiKey, appId, siteKey = "" }) {
  const configPath = join(dir, "firebase-config.js");
  const scriptPath = join(dir, "script.js");
  let config = readFileSync(configPath, "utf8");
  if (!projectId) throw new Error("landing page: PROJECT_ID is missing");
  if (config.includes(`projectId: ${JSON.stringify(projectId)}`)) return false;

  if (!apiKey) throw new Error("landing page: VITE_FIREBASE_API_KEY is missing");
  const projectNumber = /^1:(\d+):web:[0-9a-f]+$/.exec(appId ?? "")?.[1];
  if (!projectNumber) throw new Error("landing page: VITE_FIREBASE_APP_ID must look like 1:<project number>:web:<id>");

  const values = {
    apiKey,
    authDomain: `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket: `${projectId}.firebasestorage.app`,
    messagingSenderId: projectNumber,
    appId,
  };
  const previous = [];
  for (const [key, value] of Object.entries(values)) {
    // Two spaces: the fields of `firebaseConfig`, not the emulator's `projectId` further down.
    const done = replaceLiteral(config, `^(  ${key}: )"([^"]*)"`, value, key);
    config = done.text;
    previous.push(done.previous);
  }
  const site = replaceLiteral(config, `^(export const RECAPTCHA_ENTERPRISE_SITE_KEY = )"([^"]*)"`, siteKey, "App Check key");
  // Analytics count the public page only, the one committed: an empty id also hides the consent banner (script.js).
  const script = replaceLiteral(readFileSync(scriptPath, "utf8"), `^(const GA_ID = )"([^"]*)"`, "", "GA_ID");
  previous.push(site.previous, script.previous);
  writeFileSync(configPath, site.text);
  writeFileSync(scriptPath, script.text);

  // Nothing of the other project may be left in what gets deployed (app/ is a separate build, checked by deploy.yml).
  for (const name of readdirSync(dir).filter((n) => /\.(js|html|css)$/.test(n))) {
    const text = readFileSync(join(dir, name), "utf8");
    const left = previous.find((value) => value && text.includes(value));
    if (left) throw new Error(`landing page: ${name} still contains ${left}`);
  }
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PROJECT_ID, VITE_FIREBASE_API_KEY, VITE_FIREBASE_APP_ID, VITE_APPCHECK_SITE_KEY } = process.env;
  try {
    const changed = configureLanding({
      dir: fileURLToPath(new URL("../../apps/landing", import.meta.url)),
      projectId: PROJECT_ID,
      apiKey: VITE_FIREBASE_API_KEY,
      appId: VITE_FIREBASE_APP_ID,
      siteKey: VITE_APPCHECK_SITE_KEY,
    });
    console.log(changed ? `Landing page set to ${PROJECT_ID}, analytics off.` : `Landing page already set to ${PROJECT_ID}.`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
