#!/usr/bin/env node
// Connect a WhatsApp Business phone number (Cloud API "phone number id") to a business: writes
// businesses/{businessId}.whatsapp and the server-only routing document whatsappNumbers/{phoneNumberId}.
//
//   node scripts/link-whatsapp-number.mjs <businessId> <phoneNumberId> <displayPhone E.164> [--yes]
//
// Emulator: FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_PROJECT_ID=demo-rdvia node scripts/link-whatsapp-number.mjs …
// Real project: GOOGLE_APPLICATION_CREDENTIALS + FIREBASE_PROJECT_ID, and --yes (it writes to that project).
// The phone number id is in Meta's WhatsApp Manager / App Dashboard (WhatsApp → API Setup).
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

const [businessId, phoneNumberId, displayPhone] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const confirmed = process.argv.includes("--yes");
const useEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;

if (!businessId || !/^[0-9]{5,32}$/.test(phoneNumberId ?? "") || !/^\+[1-9][0-9]{7,14}$/.test(displayPhone ?? "")) {
  console.error("usage: link-whatsapp-number.mjs <businessId> <phoneNumberId (digits)> <displayPhone +216…> [--yes]");
  process.exit(2);
}
if (!useEmulator && !confirmed) {
  console.error(`Refusing to write to project ${projectId ?? "(from credentials)"} without --yes.`);
  process.exit(2);
}

initializeApp({ ...(useEmulator ? {} : { credential: applicationDefault() }), ...(projectId ? { projectId } : {}) });
const db = getFirestore();
const business = db.doc(`businesses/${businessId}`);
const route = db.doc(`whatsappNumbers/${phoneNumberId}`);

await db.runTransaction(async (tx) => {
  const [b, r] = await Promise.all([tx.get(business), tx.get(route)]);
  if (!b.exists) throw new Error(`business ${businessId} not found`);
  if (r.exists && r.get("businessId") !== businessId) throw new Error("this number is linked to another business");
  const previous = b.get("whatsapp")?.phoneNumberId;
  if (previous && previous !== phoneNumberId) tx.delete(db.doc(`whatsappNumbers/${previous}`));
  tx.update(business, { whatsapp: { phoneNumberId, displayPhone }, updatedAt: FieldValue.serverTimestamp() });
  tx.set(route, { businessId, displayPhone, createdAt: FieldValue.serverTimestamp() });
});
console.log(`linked ${phoneNumberId} to business ${businessId}${useEmulator ? " (emulator)" : ""}`);
