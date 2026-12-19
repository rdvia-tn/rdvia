// Firestore rules tests for tenant data under businesses/{businessId}. Run with: pnpm test:rules.
// Clients only read their own business (role claim `r`), never write: writes go through the `api` function.
// A Rdvia operator reads a business they opened with support access, until it ends (ADR-0022).
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from "firebase/firestore";

const A = "bizA";
const B = "bizB";
const OWNER_ONLY = ["auditLog", "invitations", "invoices"];
const SERVER_ONLY = ["slotLocks", "conversationKeys", "supportAccess"];
const SUBCOLLECTIONS = [
  "members",
  "services",
  "staff",
  "exceptions",
  "clients",
  "appointments",
  "conversations",
  "reminders",
  "payments",
  "calls",
];
const SERVER_ONLY_TOP_LEVEL = [
  "whatsappNumbers",
  "webhookEvents",
  "providerMessages",
  "deadLetters",
  "paymentRefs",
  "paymentEvents",
  "voiceCalls",
  "voiceNonces",
  "pushDevices",
  "pushEvents",
  "pushTickets",
  "rateLimits",
  "platformAdmins",
  "operatorAudit",
];
let env;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-rdvia",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") },
  });
});
afterAll(async () => {
  await env?.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const biz of [A, B]) {
      await setDoc(doc(db, "businesses", biz), { name: biz });
      for (const sub of [...SUBCOLLECTIONS, ...OWNER_ONLY, ...SERVER_ONLY]) {
        await setDoc(doc(db, "businesses", biz, sub, "doc1"), { v: 1 });
      }
      await setDoc(doc(db, "businesses", biz, "conversations", "doc1", "messages", "m1"), { v: 1 });
    }
    for (const top of SERVER_ONLY_TOP_LEVEL) await setDoc(doc(db, top, "doc1"), { businessId: A });
  });
});

const as = (uid, roles) => env.authenticatedContext(uid, roles ? { r: roles } : {}).firestore();
const owner = () => as("owner", { [A]: "owner" });
const staff = () => as("staff", { [A]: "staff" });
const ownerOfB = () => as("other", { [B]: "owner" });
const noClaims = () => as("nobody");
const anon = () => env.unauthenticatedContext().firestore();

describe("accountRequests/{uid} (ADR-0019)", () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "accountRequests", "nobody"), { status: "pending" });
      await setDoc(doc(ctx.firestore(), "accountRequests", "owner"), { status: "approved" });
    });
  });
  test("a user reads their own request", async () => {
    await assertSucceeds(getDoc(doc(noClaims(), "accountRequests", "nobody")));
  });
  test("nobody reads another user's request or lists them", async () => {
    await assertFails(getDoc(doc(owner(), "accountRequests", "nobody")));
    await assertFails(getDoc(doc(anon(), "accountRequests", "nobody")));
    await assertFails(getDocs(collection(owner(), "accountRequests")));
  });
  test("nobody approves themselves or writes a request from a client", async () => {
    await assertFails(updateDoc(doc(noClaims(), "accountRequests", "nobody"), { status: "approved" }));
    await assertFails(setDoc(doc(as("newcomer"), "accountRequests", "newcomer"), { status: "approved" }));
    await assertFails(deleteDoc(doc(noClaims(), "accountRequests", "nobody")));
  });
});

describe("business document", () => {
  test("members can get their business", async () => {
    await assertSucceeds(getDoc(doc(owner(), "businesses", A)));
    await assertSucceeds(getDoc(doc(staff(), "businesses", A)));
  });
  test("other tenants, users without claims and anonymous users cannot", async () => {
    await assertFails(getDoc(doc(ownerOfB(), "businesses", A)));
    await assertFails(getDoc(doc(noClaims(), "businesses", A)));
    await assertFails(getDoc(doc(anon(), "businesses", A)));
  });
  test("a forged role value is not accepted", async () => {
    await assertFails(getDoc(doc(as("x", { [A]: "admin" }), "businesses", A)));
  });
  test("nobody can list businesses", async () => {
    await assertFails(getDocs(collection(owner(), "businesses")));
  });
  test("clients cannot write the business document", async () => {
    await assertFails(setDoc(doc(owner(), "businesses", A), { name: "x" }));
    await assertFails(updateDoc(doc(owner(), "businesses", A), { onboarded: true }));
    await assertFails(deleteDoc(doc(owner(), "businesses", A)));
    await assertFails(setDoc(doc(noClaims(), "businesses", "new"), { name: "x" }));
  });
});

describe.each(SUBCOLLECTIONS)("businesses/{id}/%s", (sub) => {
  test("owner and staff of the business can get and list", async () => {
    for (const db of [owner(), staff()]) {
      await assertSucceeds(getDoc(doc(db, "businesses", A, sub, "doc1")));
      await assertSucceeds(getDocs(collection(db, "businesses", A, sub)));
    }
  });
  test("other tenants and anonymous users cannot read", async () => {
    await assertFails(getDoc(doc(ownerOfB(), "businesses", A, sub, "doc1")));
    await assertFails(getDocs(collection(ownerOfB(), "businesses", A, sub)));
    await assertFails(getDocs(collection(anon(), "businesses", A, sub)));
  });
  test("nobody can write from a client, not even the owner", async () => {
    await assertFails(setDoc(doc(owner(), "businesses", A, sub, "new"), { v: 1 }));
    await assertFails(updateDoc(doc(owner(), "businesses", A, sub, "doc1"), { v: 2 }));
    await assertFails(deleteDoc(doc(owner(), "businesses", A, sub, "doc1")));
  });
});

describe("audit log", () => {
  test("only owners can read", async () => {
    await assertSucceeds(getDocs(collection(owner(), "businesses", A, "auditLog")));
    await assertFails(getDocs(collection(staff(), "businesses", A, "auditLog")));
    await assertFails(getDocs(collection(ownerOfB(), "businesses", A, "auditLog")));
  });
  test("is append-only from the server: no client writes", async () => {
    await assertFails(setDoc(doc(owner(), "businesses", A, "auditLog", "x"), { action: "fake" }));
    await assertFails(deleteDoc(doc(owner(), "businesses", A, "auditLog", "doc1")));
  });
});

describe("conversation messages", () => {
  const messages = (db, biz = A) => collection(db, "businesses", biz, "conversations", "doc1", "messages");
  test("owner and staff can read the messages of their business", async () => {
    for (const db of [owner(), staff()]) {
      await assertSucceeds(getDocs(messages(db)));
      await assertSucceeds(getDoc(doc(messages(db), "m1")));
    }
  });
  test("other tenants and anonymous users cannot read", async () => {
    await assertFails(getDocs(messages(ownerOfB())));
    await assertFails(getDoc(doc(messages(anon()), "m1")));
  });
  test("nobody can write a message from a client (replies go through the api function)", async () => {
    await assertFails(setDoc(doc(messages(owner()), "new"), { text: "hi" }));
    await assertFails(updateDoc(doc(messages(staff()), "m1"), { text: "edited" }));
    await assertFails(deleteDoc(doc(messages(owner()), "m1")));
  });
});

describe("invitations", () => {
  test("only owners of the business can read", async () => {
    await assertSucceeds(getDocs(collection(owner(), "businesses", A, "invitations")));
    await assertFails(getDocs(collection(staff(), "businesses", A, "invitations")));
    await assertFails(getDoc(doc(ownerOfB(), "businesses", A, "invitations", "doc1")));
    await assertFails(getDoc(doc(noClaims(), "businesses", A, "invitations", "doc1")));
  });
  test("no client writes", async () => {
    await assertFails(setDoc(doc(owner(), "businesses", A, "invitations", "new"), { role: "staff" }));
    await assertFails(updateDoc(doc(owner(), "businesses", A, "invitations", "doc1"), { status: "accepted" }));
  });
});

describe("invoices", () => {
  test("only owners of the business can read", async () => {
    await assertSucceeds(getDocs(collection(owner(), "businesses", A, "invoices")));
    await assertSucceeds(getDoc(doc(owner(), "businesses", A, "invoices", "doc1")));
    await assertFails(getDocs(collection(staff(), "businesses", A, "invoices")));
    await assertFails(getDoc(doc(ownerOfB(), "businesses", A, "invoices", "doc1")));
    await assertFails(getDoc(doc(noClaims(), "businesses", A, "invoices", "doc1")));
    await assertFails(getDoc(doc(anon(), "businesses", A, "invoices", "doc1")));
  });
  test("no client writes: an owner cannot mark an invoice paid or create one", async () => {
    await assertFails(updateDoc(doc(owner(), "businesses", A, "invoices", "doc1"), { status: "paid" }));
    await assertFails(setDoc(doc(owner(), "businesses", A, "invoices", "new"), { status: "paid" }));
    await assertFails(deleteDoc(doc(owner(), "businesses", A, "invoices", "doc1")));
  });
  test("an owner cannot change the subscription on the business document", async () => {
    await assertFails(updateDoc(doc(owner(), "businesses", A), { "subscription.paidThrough": new Date(2099, 0, 1) }));
  });
});

describe("support access (ADR-0022)", () => {
  const HOUR = 60 * 60 * 1000;
  const operator = (uid = "op") => env.authenticatedContext(uid, { pa: true }).firestore();
  const messages = (db, biz = A) => collection(db, "businesses", biz, "conversations", "doc1", "messages");

  /** What the `api` function writes: the operator list, and the access an operator opened on a business. */
  async function grant({ uid = "op", admin = true, biz = A, expireAt = new Date(Date.now() + HOUR) } = {}) {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      if (admin) await setDoc(doc(db, "platformAdmins", uid), { email: null });
      if (expireAt) await setDoc(doc(db, "businesses", biz, "supportAccess", uid), { openedAt: new Date(), expireAt });
    });
  }
  const readsNothing = async (db, biz = A) => {
    await assertFails(getDoc(doc(db, "businesses", biz)));
    for (const sub of [...SUBCOLLECTIONS, ...OWNER_ONLY]) {
      await assertFails(getDoc(doc(db, "businesses", biz, sub, "doc1")));
      await assertFails(getDocs(collection(db, "businesses", biz, sub)));
    }
    await assertFails(getDocs(messages(db, biz)));
  };

  test("an operator who opened the business reads what its owner reads", async () => {
    await grant();
    const db = operator();
    await assertSucceeds(getDoc(doc(db, "businesses", A)));
    for (const sub of [...SUBCOLLECTIONS, ...OWNER_ONLY]) {
      await assertSucceeds(getDoc(doc(db, "businesses", A, sub, "doc1")));
      await assertSucceeds(getDocs(collection(db, "businesses", A, sub)));
    }
    await assertSucceeds(getDocs(messages(db)));
    await assertSucceeds(getDoc(doc(messages(db), "m1")));
  });
  test("and still writes nothing from a client", async () => {
    await grant();
    const db = operator();
    await assertFails(updateDoc(doc(db, "businesses", A), { name: "x" }));
    for (const sub of [...SUBCOLLECTIONS, ...OWNER_ONLY]) {
      await assertFails(setDoc(doc(db, "businesses", A, sub, "new"), { v: 1 }));
      await assertFails(updateDoc(doc(db, "businesses", A, sub, "doc1"), { v: 2 }));
      await assertFails(deleteDoc(doc(db, "businesses", A, sub, "doc1")));
    }
    await assertFails(setDoc(doc(messages(db), "new"), { text: "hi" }));
  });
  test("server-only data stays closed, and businesses cannot be listed", async () => {
    await grant();
    const db = operator();
    for (const sub of SERVER_ONLY) {
      await assertFails(getDoc(doc(db, "businesses", A, sub, "doc1")));
      await assertFails(getDocs(collection(db, "businesses", A, sub)));
    }
    await assertFails(getDocs(collection(db, "businesses")));
    await assertFails(getDoc(doc(db, "platformAdmins", "op")));
    // Super admins' own record of account actions (ADR-0023) is read in the console only.
    await assertFails(getDoc(doc(db, "operatorAudit", "doc1")));
    await assertFails(getDocs(collection(db, "operatorAudit")));
    await assertFails(setDoc(doc(db, "operatorAudit", "x"), { action: "account.delete" }));
  });
  test("only the opened business is readable", async () => {
    await grant();
    await readsNothing(operator(), B);
  });
  test("an operator who has not opened the business reads nothing", async () => {
    await grant({ expireAt: null });
    await readsNothing(operator());
  });
  test("the access ends at its time", async () => {
    await grant({ expireAt: new Date(Date.now() - 1000) });
    await readsNothing(operator());
  });
  test("another operator's access does not count", async () => {
    await grant();
    await grant({ uid: "op2", expireAt: null });
    await readsNothing(operator("op2"));
  });
  test("a revoked operator reads nothing, even with access still open", async () => {
    await grant({ admin: false });
    await readsNothing(operator());
  });
  test("the access document alone is not enough: the `pa` claim is needed", async () => {
    await grant({ uid: "nobody" });
    await readsNothing(noClaims());
    await grant({ uid: "other" });
    await readsNothing(ownerOfB());
  });
  test("nobody opens a business from a client or reads who did", async () => {
    await grant({ expireAt: null });
    const access = (db, uid = "op") => doc(db, "businesses", A, "supportAccess", uid);
    const forged = { openedAt: new Date(), expireAt: new Date(Date.now() + HOUR) };
    await assertFails(setDoc(access(operator()), forged));
    await assertFails(setDoc(access(owner(), "owner"), forged));
    await grant();
    await assertFails(updateDoc(access(operator()), { expireAt: new Date(Date.now() + 24 * HOUR) }));
    await assertFails(deleteDoc(access(operator())));
    await assertFails(getDoc(access(operator())));
    await assertFails(getDoc(access(owner())));
    await assertFails(getDocs(collection(owner(), "businesses", A, "supportAccess")));
  });
});

describe("notifications (ADR-0024)", () => {
  const HOUR = 60 * 60 * 1000;
  const feed = (db, biz = A) => collection(db, "businesses", biz, "notifications");
  const teamOnly = (db, biz = A) => query(feed(db, biz), where("audience", "==", "team"));
  const superAdmin = (uid = "op") => env.authenticatedContext(uid, { pa: true }).firestore();

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const biz of [A, B]) {
        await setDoc(doc(db, "businesses", biz, "notifications", "team1"), { audience: "team", action: "appointment.create" });
        await setDoc(doc(db, "businesses", biz, "notifications", "owner1"), { audience: "owners", action: "invoice.paid" });
      }
      await setDoc(doc(db, "operatorNotifications", "n1"), { action: "account.request" });
      await setDoc(doc(db, "platformAdmins", "op"), { email: null });
    });
  });

  test("the owner reads every notification of the business", async () => {
    await assertSucceeds(getDocs(feed(owner())));
    await assertSucceeds(getDoc(doc(feed(owner()), "owner1")));
    await assertSucceeds(getDoc(doc(feed(owner()), "team1")));
  });
  test("staff read the team's only, and must ask for them", async () => {
    await assertSucceeds(getDocs(teamOnly(staff())));
    await assertSucceeds(getDoc(doc(feed(staff()), "team1")));
    await assertFails(getDoc(doc(feed(staff()), "owner1")));
    await assertFails(getDocs(feed(staff())));
  });
  test("another business and strangers read nothing", async () => {
    for (const db of [ownerOfB(), noClaims(), anon()]) {
      await assertFails(getDocs(feed(db)));
      await assertFails(getDocs(teamOnly(db)));
      await assertFails(getDoc(doc(feed(db), "team1")));
    }
  });
  test("a super admin reads a business's notifications only with support access", async () => {
    await assertFails(getDocs(feed(superAdmin())));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "businesses", A, "supportAccess", "op"), {
        openedAt: new Date(),
        expireAt: new Date(Date.now() + HOUR),
      });
    });
    await assertSucceeds(getDocs(feed(superAdmin())));
    await assertFails(getDocs(feed(superAdmin(), B)));
  });
  test("nobody writes one from a client", async () => {
    for (const db of [owner(), staff(), superAdmin()]) {
      await assertFails(setDoc(doc(feed(db), "x"), { audience: "team", action: "appointment.create" }));
      await assertFails(updateDoc(doc(feed(db), "team1"), { audience: "owners" }));
      await assertFails(deleteDoc(doc(feed(db), "team1")));
    }
  });
  test("super admins read the platform's notifications; nobody else does, and nobody writes them", async () => {
    await assertSucceeds(getDocs(collection(superAdmin(), "operatorNotifications")));
    await assertSucceeds(getDoc(doc(superAdmin(), "operatorNotifications", "n1")));
    // The claim alone is not enough: the operator list is checked too, so taking the role away ends it at once.
    await assertFails(getDocs(collection(superAdmin("former"), "operatorNotifications")));
    for (const db of [owner(), staff(), noClaims(), anon()]) {
      await assertFails(getDocs(collection(db, "operatorNotifications")));
      await assertFails(getDoc(doc(db, "operatorNotifications", "n1")));
    }
    await assertFails(setDoc(doc(superAdmin(), "operatorNotifications", "x"), { action: "account.request" }));
    await assertFails(deleteDoc(doc(superAdmin(), "operatorNotifications", "n1")));
  });
});

describe("server-only data", () => {
  test("conversation keys are not readable or writable by clients", async () => {
    await assertFails(getDocs(collection(owner(), "businesses", A, "conversationKeys")));
    await assertFails(getDoc(doc(staff(), "businesses", A, "conversationKeys", "doc1")));
    await assertFails(setDoc(doc(owner(), "businesses", A, "conversationKeys", "x"), { a: 1 }));
  });
  test.each(SERVER_ONLY_TOP_LEVEL)("%s is closed to every client", async (top) => {
    for (const db of [owner(), staff(), noClaims(), anon()]) {
      await assertFails(getDoc(doc(db, top, "doc1")));
      await assertFails(getDocs(collection(db, top)));
      await assertFails(setDoc(doc(db, top, "x"), { businessId: A }));
    }
  });
  test("slot locks are not readable or writable by clients", async () => {
    await assertFails(getDocs(collection(owner(), "businesses", A, "slotLocks")));
    await assertFails(setDoc(doc(owner(), "businesses", A, "slotLocks", "x"), { a: 1 }));
  });
  test("unknown subcollections and top-level collections are denied", async () => {
    await assertFails(getDocs(collection(owner(), "businesses", A, "secrets")));
    await assertFails(getDoc(doc(owner(), "_health", "ping")));
    await assertFails(setDoc(doc(owner(), "anything", "x"), { a: 1 }));
  });
});

test("fixture sanity: rules file mentions every tenant subcollection", () => {
  const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  for (const sub of [...SUBCOLLECTIONS, ...OWNER_ONLY, ...SERVER_ONLY, "messages"]) {
    expect(rules).toContain(`/${sub}/`);
  }
  for (const top of SERVER_ONLY_TOP_LEVEL) expect(rules).toContain(`/${top}/`);
});
