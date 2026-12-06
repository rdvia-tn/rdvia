#!/usr/bin/env node
// Export the `waitlist` collection to CSV (UTF-8 with BOM so Excel shows Arabic correctly).
//
//   GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json node scripts/export-waitlist.mjs [out.csv]
//
// Project: FIREBASE_PROJECT_ID / GOOGLE_CLOUD_PROJECT env, else the key's project.
// Against the emulator: FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_PROJECT_ID=demo-rdvia node scripts/export-waitlist.mjs
// Needs read access to Firestore (e.g. role "Cloud Datastore Viewer"). The Admin SDK bypasses security rules.
import { writeFileSync } from "node:fs";
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const out = process.argv[2] || `waitlist-${new Date().toISOString().slice(0, 10)}.csv`;
const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
const useEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

initializeApp({ ...(useEmulator ? {} : { credential: applicationDefault() }), ...(projectId ? { projectId } : {}) });
const db = getFirestore();

const COLUMNS = [
  "created_at", "whatsapp", "business_type", "business_name", "email", "language", "consent",
  "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "page", "referrer"
];

// Spreadsheet formula injection guard (OWASP): free text is prefixed with ' when it starts with a control
// character (TAB, CR, LF, ...) or with = + - @ (also full-width) after any leading whitespace/control chars,
// e.g. "\n=HYPERLINK(...)" from a crafted utm_* URL parameter.
// `whatsapp` is excluded: the rules only accept + followed by digits.
const SAFE = new Set(["whatsapp", "created_at", "consent"]);
const FORMULA = /^[\x00-\x1f]|^[\s\x00-\x1f]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/;
function cell(key, value) {
  let s;
  if (value == null) s = "";
  else if (typeof value.toDate === "function") s = value.toDate().toISOString();
  else s = String(value);
  if (!SAFE.has(key) && FORMULA.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const snap = await db.collection("waitlist").orderBy("created_at").get();
const lines = [COLUMNS.join(",")];
for (const d of snap.docs) {
  const data = d.data();
  lines.push(COLUMNS.map((k) => cell(k, data[k])).join(","));
}
writeFileSync(out, "﻿" + lines.join("\r\n") + "\r\n", "utf8");
console.log(`Exported ${snap.size} sign-ups to ${out}`);
