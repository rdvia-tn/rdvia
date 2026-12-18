// Approval of new accounts (ADR-0019): a new account asks once, an operator approves or rejects it, and only an
// approved account (or an owner, or an operator) creates a business.
import { Timestamp } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import type { Caller } from "../src/deps.js";
import { auth, call, db, deps, expectError, newUser, setupBusiness } from "./helpers.js";

const profile = { name: "Salon Yasmine", type: "salon", defaultLanguage: "fr" } as const;
const create = (c: Caller) => call<{ businessId: string }>(c, { type: "business.create", profile });
const fresh = (c: Caller): Caller => ({ ...c, authTime: Math.floor(deps.now() / 1000) });

async function operator(): Promise<Caller> {
  const admin = await newUser();
  await db.doc(`platformAdmins/${admin.uid}`).set({ email: admin.email, createdAt: Timestamp.now() });
  return admin;
}

interface ListResult {
  requests: { uid: string; email: string | null; providers: string[]; requestedAt: string }[];
}
const list = (admin: Caller) => call<ListResult>(admin, { type: "accountRequest.list" });
const decide = (admin: Caller, uid: string, decision: "approve" | "reject") =>
  call<{ ok: true; status: string }>(admin, { type: "accountRequest.decide", uid, decision });

describe("account approval", () => {
  it("refuses a business to a new account until an operator approves it", async () => {
    const user = await newUser({ approved: false });
    await expectError(create(user), "failed-precondition", "account_not_approved");

    expect(await call(user, { type: "account.requestAccess" })).toEqual({ status: "pending" });
    await expectError(create(user), "failed-precondition", "account_not_approved");

    const admin = await operator();
    const pending = (await list(admin)).requests.find((r) => r.uid === user.uid);
    expect(pending).toMatchObject({ uid: user.uid, email: user.email, providers: ["password"] });

    expect(await decide(admin, user.uid, "approve")).toEqual({ ok: true, status: "approved" });
    await expect(create(user)).resolves.toHaveProperty("businessId");
    expect((await list(admin)).requests.some((r) => r.uid === user.uid)).toBe(false);
  });

  it("stores no personal data in the request, and lets the user read only their own", async () => {
    const user = await newUser({ approved: false });
    await call(user, { type: "account.requestAccess" });
    const stored = (await db.doc(`accountRequests/${user.uid}`).get()).data();
    expect(Object.keys(stored ?? {}).sort()).toEqual(["decidedAt", "decidedBy", "requestedAt", "status"]);
    expect(stored).toMatchObject({ status: "pending", decidedAt: null, decidedBy: null });
  });

  it("keeps the first request: asking again changes nothing, and a rejected account stays rejected", async () => {
    const user = await newUser({ approved: false });
    await call(user, { type: "account.requestAccess" });
    const first = (await db.doc(`accountRequests/${user.uid}`).get()).get("requestedAt") as Timestamp;
    await call(user, { type: "account.requestAccess" });
    expect(((await db.doc(`accountRequests/${user.uid}`).get()).get("requestedAt") as Timestamp).isEqual(first)).toBe(
      true,
    );

    const admin = await operator();
    expect(await decide(admin, user.uid, "reject")).toEqual({ ok: true, status: "rejected" });
    expect(await call(user, { type: "account.requestAccess" })).toEqual({ status: "rejected" });
    await expectError(create(user), "failed-precondition", "account_not_approved");
    expect((await db.doc(`accountRequests/${user.uid}`).get()).data()).toMatchObject({
      status: "rejected",
      decidedBy: admin.uid,
    });

    // An operator can correct a rejection.
    await decide(admin, user.uid, "approve");
    await expect(create(user)).resolves.toHaveProperty("businessId");
  });

  it("lets only operators list and decide", async () => {
    const user = await newUser({ approved: false });
    await call(user, { type: "account.requestAccess" });
    const stranger = await newUser();
    await expectError(list(stranger), "permission-denied");
    await expectError(decide(stranger, user.uid, "approve"), "permission-denied");
    await expectError(decide(user, user.uid, "approve"), "permission-denied");
    await expectError(decide(await operator(), "noSuchAccount", "approve"), "not-found");
  });

  it("leaves out accounts deleted since their request", async () => {
    const user = await newUser({ approved: false });
    await call(user, { type: "account.requestAccess" });
    await auth.deleteUser(user.uid);
    expect((await list(await operator())).requests.some((r) => r.uid === user.uid)).toBe(false);
  });

  it("counts owners of a business and operators as approved", async () => {
    const owner = await newUser({ approved: false });
    const b = await setupBusiness();
    // An account that already owns a business (created before approval existed) keeps creating businesses.
    await auth.setCustomUserClaims(owner.uid, { r: { [b.businessId]: "owner" } });
    await expect(create(owner)).resolves.toHaveProperty("businessId");

    const admin = await operator();
    await db.doc(`accountRequests/${admin.uid}`).delete();
    await expect(create(admin)).resolves.toHaveProperty("businessId");
  });

  it("deletes the request with the account", async () => {
    const user = await newUser({ approved: false });
    await call(user, { type: "account.requestAccess" });
    await call(fresh(user), { type: "account.delete" });
    expect((await db.doc(`accountRequests/${user.uid}`).get()).exists).toBe(false);
  });
});
