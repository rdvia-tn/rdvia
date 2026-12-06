// Firestore rules tests for the landing page waitlist. Run with: pnpm test:rules (starts the Firestore emulator).
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, test } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc, Timestamp } from "firebase/firestore";

const PHONE = "+21620123456";
let env;
let db;

const valid = (over = {}) => ({
  whatsapp: PHONE,
  business_type: "dentist",
  business_name: "Cabinet Dentaire El Menzah",
  email: "",
  consent: true,
  language: "ar",
  page: "https://rdvia.example/?lang=ar",
  referrer: "",
  utm_source: "facebook",
  created_at: serverTimestamp(),
  ...over
});
const without = (key) => { const d = valid(); delete d[key]; return d; };
const ref = (id = PHONE) => doc(db, "waitlist", id);

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-rdvia",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") }
  });
});
afterAll(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  db = env.unauthenticatedContext().firestore();
});

// Seed a document bypassing rules (simulates an earlier sign-up).
async function seed() {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), "waitlist", PHONE), { ...valid(), created_at: Timestamp.now() }));
}

describe("create", () => {
  test("valid sign-up is allowed", () => assertSucceeds(setDoc(ref(), valid())));
  test("valid sign-up without optional utm_* is allowed", () => assertSucceeds(setDoc(ref(), without("utm_source"))));
  test("empty business_name / email / referrer are allowed", () =>
    assertSucceeds(setDoc(ref(), valid({ business_name: "", email: "", referrer: "" }))));

  test("duplicate number is denied (it is an update)", async () => {
    await assertSucceeds(setDoc(ref(), valid()));
    await assertFails(setDoc(ref(), valid({ business_type: "gym" })));
  });

  for (const key of ["whatsapp", "business_type", "business_name", "email", "consent", "language", "page", "referrer", "created_at"]) {
    test(`missing required field "${key}" is denied`, () => assertFails(setDoc(ref(), without(key))));
  }

  test("bad business_type enum is denied", () => assertFails(setDoc(ref(), valid({ business_type: "restaurant" }))));
  test("bad language enum is denied", () => assertFails(setDoc(ref(), valid({ language: "de" }))));
  test("oversized business_name is denied", () => assertFails(setDoc(ref(), valid({ business_name: "x".repeat(121) }))));
  test("business_name at the limit is allowed", () => assertSucceeds(setDoc(ref(), valid({ business_name: "x".repeat(120) }))));
  test("valid email is allowed", () => assertSucceeds(setDoc(ref(), valid({ email: "salma@clinique.tn" }))));
  test("oversized email is denied", () => assertFails(setDoc(ref(), valid({ email: "a@" + "x".repeat(250) + ".tn" }))));
  for (const bad of ["not-an-email", "a@b", "a@b.c", "a b@c.tn", "a@@c.tn", " a@c.tn"]) {
    test(`malformed email "${bad}" is denied`, () => assertFails(setDoc(ref(), valid({ email: bad }))));
  }
  test("oversized utm string is denied", () => assertFails(setDoc(ref(), valid({ utm_campaign: "x".repeat(201) }))));
  test("oversized page is denied", () => assertFails(setDoc(ref(), valid({ page: "x".repeat(501) }))));
  test("extra field is denied", () => assertFails(setDoc(ref(), valid({ is_admin: true }))));
  test("wrong type is denied", () => assertFails(setDoc(ref(), valid({ business_name: 42 }))));
  test("whatsapp not equal to document ID is denied", () => assertFails(setDoc(ref("+21699999999"), valid())));
  test("non-E.164 whatsapp is denied", () => assertFails(setDoc(ref("21620123456"), valid({ whatsapp: "21620123456" }))));
  test("consent false is denied", () => assertFails(setDoc(ref(), valid({ consent: false }))));
  test("client-supplied created_at is denied", () => assertFails(setDoc(ref(), valid({ created_at: Timestamp.now() }))));
  test("writes to other collections are denied", () => assertFails(setDoc(doc(db, "other", "x"), { a: 1 })));
});

describe("read / update / delete", () => {
  test("get is denied", async () => { await seed(); await assertFails(getDoc(ref())); });
  test("list query is denied", async () => { await seed(); await assertFails(getDocs(collection(db, "waitlist"))); });
  test("update is denied", async () => { await seed(); await assertFails(updateDoc(ref(), { business_name: "hacked" })); });
  test("delete is denied", async () => { await seed(); await assertFails(deleteDoc(ref())); });
  test("get of a missing doc is denied", () => assertFails(getDoc(ref("+21600000000"))));
});
