#!/usr/bin/env node
// Grant or revoke the Rdvia operator role (ADR-0015): operators run the billing operator commands (record payments
// received outside Rdvia, cancel invoices, extend trials) from the dashboard's /operator page.
// Writes platformAdmins/{uid} (what the `api` function checks) and the `pa` custom claim (what the dashboard uses to
// show the page). The user signs out and in again, or waits up to an hour, for the claim to reach the dashboard.
//
//   node scripts/platform-admin.mjs grant|revoke <email> [--yes]
//
// Emulator: FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIREBASE_PROJECT_ID=demo-rdvia node scripts/platform-admin.mjs grant ops@example.com
// Real project: GOOGLE_APPLICATION_CREDENTIALS + FIREBASE_PROJECT_ID, and --yes (it writes to that project).
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

const [action, email] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const confirmed = process.argv.includes("--yes");
const useEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;

if (!["grant", "revoke"].includes(action ?? "") || !/^[^\s@]+@[^\s@]+[.][^\s@]{2,}$/.test(email ?? "")) {
  console.error("usage: platform-admin.mjs grant|revoke <email> [--yes]");
  process.exit(2);
}
if (!useEmulator && !confirmed) {
  console.error(`Refusing to write to project ${projectId ?? "(from credentials)"} without --yes.`);
  process.exit(2);
}

initializeApp({ ...(useEmulator ? {} : { credential: applicationDefault() }), ...(projectId ? { projectId } : {}) });
const auth = getAuth();
const db = getFirestore();

const user = await auth.getUserByEmail(email).catch(() => null);
if (!user) {
  console.error("No account with this email. The operator signs up in the dashboard first.");
  process.exit(1);
}
const ref = db.doc(`platformAdmins/${user.uid}`);
// Keep the other claims (`r`: business roles, set by the functions).
const claims = { ...user.customClaims };
delete claims.pa;

if (action === "grant") {
  await ref.set({ email: user.email ?? null, createdAt: FieldValue.serverTimestamp() });
  await auth.setCustomUserClaims(user.uid, { ...claims, pa: true });
} else {
  await ref.delete();
  await auth.setCustomUserClaims(user.uid, claims);
  await auth.revokeRefreshTokens(user.uid);
}
console.log(
  `${action === "grant" ? "granted" : "revoked"} operator role for uid ${user.uid}${useEmulator ? " (emulator)" : ""}`,
);
