#!/usr/bin/env node
// Emulator only: a demo business to try billing payments by hand (docs/runbooks/billing-payments.md). Creates, or
// resets:
//   - owner@example.test / secret123: owner of "Demo clinic" (business id `billingDemo`), past due, with invoice #1
//     paid by bank transfer and invoice #2 open;
//   - ops@example.test / secret123: a Rdvia operator (platformAdmins + `pa` claim), for the /operator page.
// Run it while `pnpm dev` is up:
//
//   pnpm --filter @rdvia/infra billing-demo
//
// Never touches a real project: it sets the emulator hosts itself and refuses a project id not starting with "demo-".
process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= "127.0.0.1:9099";
const projectId = process.env.FIREBASE_PROJECT_ID ?? "demo-rdvia";
if (!projectId.startsWith("demo-")) {
  console.error(`Refusing project ${projectId}: billing-demo only writes to the emulators (demo-* projects).`);
  process.exit(2);
}

const { initializeApp } = await import("firebase-admin/app");
const { getAuth } = await import("firebase-admin/auth");
const { getFirestore, Timestamp } = await import("firebase-admin/firestore");

initializeApp({ projectId });
const auth = getAuth();
const db = getFirestore();

const DAY = 86_400_000;
const PASSWORD = "secret123";
const BUSINESS_ID = "billingDemo";
const PRO_PRICE = 99_000; // millimes; keep in step with PLANS.pro in packages/shared/src/billing.ts
const ts = (ms) => Timestamp.fromMillis(ms);
const now = Date.now();

async function freshUser(email) {
  const existing = await auth.getUserByEmail(email).catch(() => null);
  if (existing) await auth.deleteUser(existing.uid);
  return auth.createUser({ email, password: PASSWORD, emailVerified: true });
}

const owner = await freshUser("owner@example.test");
const ops = await freshUser("ops@example.test");

// Trial ended 40 days ago, one month paid by transfer, that month ended 2 days ago: past due, invoice #2 open.
const trialEnd = now - 40 * DAY;
const paidThrough = now - 2 * DAY;
await db.recursiveDelete(db.doc(`businesses/${BUSINESS_ID}`));
await db.doc(`businesses/${BUSINESS_ID}`).set({
  name: "Demo clinic",
  type: "dentist",
  defaultLanguage: "fr",
  phone: null,
  timezone: "Africa/Tunis",
  openingHours: {},
  settings: { slotStepMin: 15, minNoticeMin: 60, maxDaysAhead: 60 },
  onboarded: true,
  ownerUid: owner.uid,
  subscription: {
    plan: "pro",
    trialEndsAt: ts(trialEnd),
    paidThrough: ts(paidThrough),
    coveredUntil: ts(paidThrough),
    openInvoiceId: "invoice2",
    invoiceCount: 2,
    updatedAt: ts(now),
  },
  createdAt: ts(trialEnd - 14 * DAY),
  updatedAt: ts(now),
});
await db.doc(`businesses/${BUSINESS_ID}/members/${owner.uid}`).set({
  role: "owner",
  email: owner.email,
  createdAt: ts(now),
});

const invoice = (number, start, end, extra) => ({
  number,
  plan: "pro",
  amountMillimes: PRO_PRICE,
  currency: "TND",
  periodStart: ts(start),
  periodEnd: ts(end),
  status: "open",
  dueAt: ts(start),
  issuedAt: ts(start - 7 * DAY),
  paidAt: null,
  payment: null,
  checkout: null,
  voidedAt: null,
  createdAt: ts(start - 7 * DAY),
  updatedAt: ts(now),
  ...extra,
});
await db.doc(`businesses/${BUSINESS_ID}/invoices/invoice1`).set(
  invoice(1, trialEnd, paidThrough, {
    status: "paid",
    paidAt: ts(trialEnd + DAY),
    payment: { method: "bank_transfer", reference: "VIR-001", recordedBy: ops.uid },
  }),
);
await db.doc(`businesses/${BUSINESS_ID}/invoices/invoice2`).set(invoice(2, paidThrough, paidThrough + 30 * DAY, {}));

await auth.setCustomUserClaims(owner.uid, { r: { [BUSINESS_ID]: "owner" } });
await db.doc(`platformAdmins/${ops.uid}`).set({ email: ops.email, createdAt: ts(now) });
await auth.setCustomUserClaims(ops.uid, { pa: true });

console.log(`Billing demo ready on the emulators (project ${projectId}):
  owner:    owner@example.test / ${PASSWORD}   → http://127.0.0.1:5173/app/billing
  operator: ops@example.test / ${PASSWORD}     → http://127.0.0.1:5173/app/operator (business id: ${BUSINESS_ID})`);
