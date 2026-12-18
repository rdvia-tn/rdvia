#!/usr/bin/env node
// Smoke-test a deployed environment: public endpoints answer, and refuse what they must.
//
//   node scripts/smoke.mjs --project <projectId> [--region europe-west1] [--dashboard https://<site>.web.app]
//   node scripts/smoke.mjs --base http://127.0.0.1:5001/demo-rdvia/europe-west1   (functions emulator)
//
// Exit code 1 when a check fails. Read-only: sends no valid signature or credential, so nothing is written.
import { parseArgs } from "node:util";
import { runSmokeChecks } from "./smoke-checks.mjs";

const { values } = parseArgs({
  // `pnpm --filter … <script> -- --flag` hands the "--" over as written (pnpm 10), and parseArgs would then read
  // every flag after it as a positional argument.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    project: { type: "string" },
    region: { type: "string", default: "europe-west1" },
    dashboard: { type: "string" },
    base: { type: "string" },
  },
});

const validProject = /^[a-z][a-z0-9-]{4,29}$/.test(values.project ?? "");
if (!values.base && !validProject) {
  console.error("usage: smoke.mjs --project <projectId> [--region europe-west1] [--dashboard https://…] | --base <functions URL>");
  process.exit(2);
}

const functionsBase = values.base ?? `https://${values.region}-${values.project}.cloudfunctions.net`;
const results = await runSmokeChecks({
  functionsBase,
  dashboardUrl: values.dashboard ?? null,
  // The default authDomain of a Firebase project, as in the dashboard's VITE_FIREBASE_AUTH_DOMAIN.
  authDomain: values.project ? `${values.project}.firebaseapp.com` : null,
});
for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name} (${r.detail})`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `${failed} of ${results.length} checks failed` : `all ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
