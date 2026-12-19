// Super admins manage accounts (ADR-0023): delete, block or unblock, give or take away the super admin role. Never
// their own account, never another super admin's (except to take the role away), and each change is recorded in
// `operatorAudit`.
import { Timestamp } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import type { Caller } from "../src/deps.js";
import { auth, call, db, expectError, NOW, setupBusiness, newUser } from "./helpers.js";

async function superAdmin(): Promise<Caller> {
  const admin = await newUser();
  await db.doc(`platformAdmins/${admin.uid}`).set({ email: admin.email, createdAt: Timestamp.now() });
  await auth.setCustomUserClaims(admin.uid, { pa: true });
  return admin;
}

const fresh = (c: Caller): Caller => ({ ...c, authTime: Math.floor(NOW / 1000) });

/** A staff member of the business, in the `members` document and the role claim, as an accepted invitation does. */
async function staffOf(businessId: string): Promise<Caller> {
  const staff = await newUser();
  await db.doc(`businesses/${businessId}/members/${staff.uid}`).set({
    role: "staff",
    email: staff.email,
    createdAt: Timestamp.now(),
  });
  await auth.setCustomUserClaims(staff.uid, { r: { [businessId]: "staff" } });
  return staff;
}

async function records(uid: string) {
  const snap = await db.collection("operatorAudit").where("target.id", "==", uid).get();
  return snap.docs.map((d) => d.data() as { action: string; actor: { uid: string }; target: { type: string } });
}

const exists = (uid: string) =>
  auth.getUser(uid).then(
    () => true,
    () => false,
  );

describe("operator.deleteAccount", () => {
  it("deletes a staff account: membership, account request and the sign-in, with a record", async () => {
    const b = await setupBusiness();
    const staff = await staffOf(b.businessId);
    const admin = await superAdmin();

    const res = await call(fresh(admin), { type: "operator.deleteAccount", uid: staff.uid });
    expect(res).toEqual({ ok: true, businessesLeft: 1 });
    expect(await exists(staff.uid)).toBe(false);
    expect((await db.doc(`businesses/${b.businessId}/members/${staff.uid}`).get()).exists).toBe(false);
    expect((await db.doc(`accountRequests/${staff.uid}`).get()).exists).toBe(false);
    // The business keeps a trace of who left and who removed them.
    const audit = await db
      .collection(`businesses/${b.businessId}/auditLog`)
      .where("action", "==", "member.remove")
      .get();
    expect(audit.docs.map((d) => d.data())).toContainEqual(
      expect.objectContaining({
        actor: { type: "operator", uid: admin.uid },
        target: { type: "member", id: staff.uid },
      }),
    );
    expect(await records(staff.uid)).toEqual([
      expect.objectContaining({ action: "account.delete", actor: { type: "operator", uid: admin.uid } }),
    ]);
  });

  it("needs a fresh sign-in, like every deletion", async () => {
    const someone = await newUser();
    await expectError(
      call(await superAdmin(), { type: "operator.deleteAccount", uid: someone.uid }),
      "failed-precondition",
      "recent_login_required",
    );
    expect(await exists(someone.uid)).toBe(true);
  });

  it("is refused while the account owns a business", async () => {
    const b = await setupBusiness();
    await expectError(
      call(fresh(await superAdmin()), { type: "operator.deleteAccount", uid: b.owner.uid }),
      "failed-precondition",
      "account_owns_business",
    );
    expect(await exists(b.owner.uid)).toBe(true);
  });

  it("never deletes the super admin's own account or another super admin's", async () => {
    const admin = await superAdmin();
    const other = await superAdmin();
    await expectError(
      call(fresh(admin), { type: "operator.deleteAccount", uid: admin.uid }),
      "failed-precondition",
      "own_account",
    );
    await expectError(
      call(fresh(admin), { type: "operator.deleteAccount", uid: other.uid }),
      "failed-precondition",
      "super_admin_account",
    );
    expect(await exists(other.uid)).toBe(true);
  });

  it("says when the account no longer exists", async () => {
    await expectError(
      call(fresh(await superAdmin()), { type: "operator.deleteAccount", uid: "no-such-account" }),
      "not-found",
    );
  });

  it("is for super admins only", async () => {
    const b = await setupBusiness();
    const staff = await staffOf(b.businessId);
    await expectError(call(fresh(b.owner), { type: "operator.deleteAccount", uid: staff.uid }), "permission-denied");
    expect(await exists(staff.uid)).toBe(true);
  });
});

describe("operator.setAccountDisabled", () => {
  it("blocks and unblocks an account, with a record each time", async () => {
    const someone = await newUser();
    const admin = await superAdmin();
    expect(await call(fresh(admin), { type: "operator.setAccountDisabled", uid: someone.uid, disabled: true })).toEqual(
      {
        ok: true,
        disabled: true,
      },
    );
    expect((await auth.getUser(someone.uid)).disabled).toBe(true);
    // Blocking twice changes nothing and records nothing.
    await call(fresh(admin), { type: "operator.setAccountDisabled", uid: someone.uid, disabled: true });
    await call(fresh(admin), { type: "operator.setAccountDisabled", uid: someone.uid, disabled: false });
    expect((await auth.getUser(someone.uid)).disabled).toBe(false);
    expect((await records(someone.uid)).map((r) => r.action).sort()).toEqual(["account.disable", "account.enable"]);
  });

  it("needs a fresh sign-in, so a stolen session cannot lock the other super admins out", async () => {
    const someone = await newUser();
    await expectError(
      call(await superAdmin(), { type: "operator.setAccountDisabled", uid: someone.uid, disabled: true }),
      "failed-precondition",
      "recent_login_required",
    );
    expect((await auth.getUser(someone.uid)).disabled).toBe(false);
  });

  it("ends the blocked account's session: its refresh tokens are revoked, not when unblocking", async () => {
    const someone = await newUser();
    const admin = fresh(await superAdmin());
    const validSince = async () => Date.parse((await auth.getUser(someone.uid)).tokensValidAfterTime ?? "0");
    const before = await validSince();
    await new Promise((resolve) => setTimeout(resolve, 1100)); // the time is kept to the second
    await call(admin, { type: "operator.setAccountDisabled", uid: someone.uid, disabled: true });
    const blocked = await validSince();
    expect(blocked).toBeGreaterThan(before);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await call(admin, { type: "operator.setAccountDisabled", uid: someone.uid, disabled: false });
    expect(await validSince()).toBe(blocked);
  });

  it("unblocks another super admin", async () => {
    const admin = await superAdmin();
    const other = await superAdmin();
    await auth.updateUser(other.uid, { disabled: true });
    await call(fresh(admin), { type: "operator.setAccountDisabled", uid: other.uid, disabled: false });
    expect((await auth.getUser(other.uid)).disabled).toBe(false);
    expect((await records(other.uid)).map((r) => r.action)).toEqual(["account.enable"]);
  });

  it("never blocks the super admin's own account or another super admin's", async () => {
    const admin = await superAdmin();
    const other = await superAdmin();
    await expectError(
      call(fresh(admin), { type: "operator.setAccountDisabled", uid: admin.uid, disabled: true }),
      "failed-precondition",
      "own_account",
    );
    await expectError(
      call(fresh(admin), { type: "operator.setAccountDisabled", uid: other.uid, disabled: true }),
      "failed-precondition",
      "super_admin_account",
    );
    expect((await auth.getUser(other.uid)).disabled).toBe(false);
  });

  it("is for super admins only", async () => {
    const someone = await newUser();
    await expectError(
      call(await newUser(), { type: "operator.setAccountDisabled", uid: someone.uid, disabled: true }),
      "permission-denied",
    );
  });
});

describe("operator.setPlatformAdmin", () => {
  it("gives the role (document and claim, keeping business roles) and takes it away", async () => {
    const b = await setupBusiness();
    const staff = await staffOf(b.businessId);
    const admin = await superAdmin();

    await call(fresh(admin), { type: "operator.setPlatformAdmin", uid: staff.uid, admin: true });
    expect((await db.doc(`platformAdmins/${staff.uid}`).get()).get("email")).toBe(staff.email);
    expect((await auth.getUser(staff.uid)).customClaims).toEqual({ r: { [b.businessId]: "staff" }, pa: true });
    // The new super admin runs super admin commands at once.
    await call(staff, { type: "operator.listBusinesses" });

    await call(fresh(admin), { type: "operator.setPlatformAdmin", uid: staff.uid, admin: false });
    expect((await db.doc(`platformAdmins/${staff.uid}`).get()).exists).toBe(false);
    expect((await auth.getUser(staff.uid)).customClaims).toEqual({ r: { [b.businessId]: "staff" } });
    await expectError(call(staff, { type: "operator.listBusinesses" }), "permission-denied");
    expect((await records(staff.uid)).map((r) => r.action).sort()).toEqual([
      "platformAdmin.grant",
      "platformAdmin.revoke",
    ]);
  });

  it("needs a fresh sign-in, so a stolen session cannot make a lasting super admin", async () => {
    const someone = await newUser();
    await expectError(
      call(await superAdmin(), { type: "operator.setPlatformAdmin", uid: someone.uid, admin: true }),
      "failed-precondition",
      "recent_login_required",
    );
    expect((await db.doc(`platformAdmins/${someone.uid}`).get()).exists).toBe(false);
  });

  it("taking the role away revokes the account's refresh tokens", async () => {
    const other = await superAdmin();
    const before = Date.parse((await auth.getUser(other.uid)).tokensValidAfterTime ?? "0");
    await new Promise((resolve) => setTimeout(resolve, 1100)); // the time is kept to the second
    await call(fresh(await superAdmin()), { type: "operator.setPlatformAdmin", uid: other.uid, admin: false });
    expect(Date.parse((await auth.getUser(other.uid)).tokensValidAfterTime ?? "0")).toBeGreaterThan(before);
  });

  it("taking the role away ends the support access that account had open", async () => {
    const b = await setupBusiness();
    const other = await superAdmin();
    await call(other, { type: "support.open", businessId: b.businessId });
    await call(fresh(await superAdmin()), { type: "operator.setPlatformAdmin", uid: other.uid, admin: false });
    await expectError(
      call(other, {
        type: "service.upsert",
        businessId: b.businessId,
        service: {
          name: { fr: "Blanchiment" },
          durationMin: 30,
          bufferMin: 0,
          priceMillimes: 90_000,
          deposit: { type: "none" },
          active: true,
        },
      }),
      "permission-denied",
    );
  });

  it("giving it twice changes nothing and records it once", async () => {
    const someone = await newUser();
    const admin = await superAdmin();
    await call(fresh(admin), { type: "operator.setPlatformAdmin", uid: someone.uid, admin: true });
    await call(fresh(admin), { type: "operator.setPlatformAdmin", uid: someone.uid, admin: true });
    expect((await records(someone.uid)).map((r) => r.action)).toEqual(["platformAdmin.grant"]);
  });

  it("never changes the super admin's own role", async () => {
    const admin = await superAdmin();
    await expectError(
      call(fresh(admin), { type: "operator.setPlatformAdmin", uid: admin.uid, admin: false }),
      "failed-precondition",
      "own_account",
    );
    expect((await db.doc(`platformAdmins/${admin.uid}`).get()).exists).toBe(true);
  });

  it("is for super admins only", async () => {
    const someone = await newUser();
    await expectError(
      call(someone, { type: "operator.setPlatformAdmin", uid: someone.uid, admin: true }),
      "permission-denied",
    );
    expect((await db.doc(`platformAdmins/${someone.uid}`).get()).exists).toBe(false);
  });
});

/** Signs in with a password through the Auth emulator's REST API (any key works there): true when accepted. */
async function signsInWith(email: string, password: string): Promise<boolean> {
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "";
  const res = await fetch(`http://${host}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  return res.ok;
}

describe("operator.setPassword", () => {
  it("sets a new password, ends the other sessions and records it without the password", async () => {
    const someone = await newUser();
    const admin = await superAdmin();
    const validSince = async () => Date.parse((await auth.getUser(someone.uid)).tokensValidAfterTime ?? "0");
    const before = await validSince();
    await new Promise((resolve) => setTimeout(resolve, 1100)); // the time is kept to the second

    const res = await call(fresh(admin), { type: "operator.setPassword", uid: someone.uid, password: "new-secret-42" });
    expect(res).toEqual({ ok: true });
    expect(await signsInWith(someone.email ?? "", "new-secret-42")).toBe(true);
    expect(await signsInWith(someone.email ?? "", "secret123")).toBe(false);
    expect(await validSince()).toBeGreaterThan(before);
    const recorded = await records(someone.uid);
    expect(recorded).toEqual([
      expect.objectContaining({ action: "account.setPassword", actor: { type: "operator", uid: admin.uid } }),
    ]);
    expect(JSON.stringify(recorded)).not.toContain("new-secret-42");
  });

  it("needs a fresh sign-in", async () => {
    const someone = await newUser();
    await expectError(
      call(await superAdmin(), { type: "operator.setPassword", uid: someone.uid, password: "new-secret-42" }),
      "failed-precondition",
      "recent_login_required",
    );
    expect(await signsInWith(someone.email ?? "", "secret123")).toBe(true);
  });

  it("refuses a short password, the super admin's own account and another super admin", async () => {
    const admin = await superAdmin();
    const other = await superAdmin();
    const someone = await newUser();
    await expectError(
      call(fresh(admin), { type: "operator.setPassword", uid: someone.uid, password: "short" }),
      "invalid-argument",
    );
    await expectError(
      call(fresh(admin), { type: "operator.setPassword", uid: admin.uid, password: "new-secret-42" }),
      "failed-precondition",
      "own_account",
    );
    await expectError(
      call(fresh(admin), { type: "operator.setPassword", uid: other.uid, password: "new-secret-42" }),
      "failed-precondition",
      "super_admin_account",
    );
    expect(await signsInWith(other.email ?? "", "secret123")).toBe(true);
  });

  it("refuses an account without an email address: it could never sign in with a password", async () => {
    const phoneOnly = await auth.createUser({});
    await expectError(
      call(fresh(await superAdmin()), { type: "operator.setPassword", uid: phoneOnly.uid, password: "new-secret-42" }),
      "failed-precondition",
      "account_without_email",
    );
    expect(await records(phoneOnly.uid)).toEqual([]);
  });

  it("is for super admins only", async () => {
    const b = await setupBusiness();
    const staff = await staffOf(b.businessId);
    await expectError(
      call(fresh(b.owner), { type: "operator.setPassword", uid: staff.uid, password: "new-secret-42" }),
      "permission-denied",
    );
    expect(await signsInWith(staff.email ?? "", "secret123")).toBe(true);
  });
});

describe("operator.sendPasswordReset", () => {
  it("returns the address to email and records it", async () => {
    const someone = await newUser();
    const admin = await superAdmin();
    expect(await call(fresh(admin), { type: "operator.sendPasswordReset", uid: someone.uid })).toEqual({
      ok: true,
      email: someone.email,
    });
    expect(await records(someone.uid)).toEqual([
      expect.objectContaining({ action: "account.sendPasswordReset", actor: { type: "operator", uid: admin.uid } }),
    ]);
  });

  it("says when the account has no email address", async () => {
    const phoneOnly = await auth.createUser({});
    await expectError(
      call(fresh(await superAdmin()), { type: "operator.sendPasswordReset", uid: phoneOnly.uid }),
      "failed-precondition",
      "account_without_email",
    );
    expect(await records(phoneOnly.uid)).toEqual([]);
  });

  it("needs a fresh sign-in and is refused on another super admin", async () => {
    const admin = await superAdmin();
    const someone = await newUser();
    await expectError(
      call(admin, { type: "operator.sendPasswordReset", uid: someone.uid }),
      "failed-precondition",
      "recent_login_required",
    );
    await expectError(
      call(fresh(admin), { type: "operator.sendPasswordReset", uid: (await superAdmin()).uid }),
      "failed-precondition",
      "super_admin_account",
    );
  });

  it("is for super admins only", async () => {
    const someone = await newUser();
    await expectError(
      call(fresh(someone), { type: "operator.sendPasswordReset", uid: someone.uid }),
      "permission-denied",
    );
  });
});
