#!/usr/bin/env node
// Grant, revoke or list the Rdvia operator role (ADR-0015): operators run the billing operator commands (record
// payments received outside Rdvia, cancel invoices, extend trials) from the dashboard's /operator page.
// `grant` writes platformAdmins/{uid} (what the `api` function checks) and the `pa` custom claim (what the dashboard
// uses to show the page). The user signs out and in again, or waits up to an hour, for the claim to reach the dashboard.
//
//   node scripts/platform-admin.mjs grant|revoke <email> [--project <projectId>] [--yes]
//   node scripts/platform-admin.mjs list [--project <projectId>]
//
// The project is --project, else FIREBASE_PROJECT_ID.
// Emulators: FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 node scripts/platform-admin.mjs grant ops@example.test --project demo-rdvia
// Real project: a service-account key in GOOGLE_APPLICATION_CREDENTIALS (docs/runbooks/billing-payments.md, "First
// operator"). Without --yes, grant and revoke only show the account they would change.
//
// Exit code 0 done, 1 failed, 2 nothing changed (usage, or --yes missing).
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { parseCommand, runCommand } from "./platform-admin-lib.mjs";

const command = parseCommand(process.argv.slice(2), process.env);
if ("error" in command) {
  console.error(command.error);
  process.exit(2);
}

initializeApp({
  ...(command.emulator ? {} : { credential: applicationDefault() }),
  projectId: command.projectId,
});

try {
  const { exitCode, lines } = await runCommand(command, { auth: getAuth(), db: getFirestore() });
  for (const line of lines) (exitCode === 0 ? console.log : console.error)(line);
  process.exitCode = exitCode;
} catch (err) {
  // Credentials, permissions, network: say what the SDK said, without a stack trace.
  console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
