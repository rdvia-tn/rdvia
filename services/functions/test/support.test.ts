// Support access (ADR-0022): Rdvia operators list every business and account, and open a business to work in it like
// its owner for an hour. Each opening is in the business's audit log.
import { Timestamp } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import { SUPPORT_ACCESS_MINUTES, type OperatorBusinessView, type OperatorUserView } from "@rdvia/shared";
import type { Caller } from "../src/deps.js";
import { addStaffMember, auth, book, call, db, expectError, makeDeps, newUser, NOW, setupBusiness } from "./helpers.js";

const HOUR = SUPPORT_ACCESS_MINUTES * 60_000;

async function operator(): Promise<Caller> {
  const admin = await newUser();
  await db.doc(`platformAdmins/${admin.uid}`).set({ email: admin.email, createdAt: Timestamp.now() });
  await auth.setCustomUserClaims(admin.uid, { pa: true });
  return admin;
}

const open = (admin: Caller, businessId: string, d = makeDeps()) =>
  call<{ ok: true; expiresAt: string }>(admin, { type: "support.open", businessId }, d);

const service = (businessId: string) => ({
  type: "service.upsert",
  businessId,
  service: {
    name: { fr: "Blanchiment" },
    durationMin: 30,
    bufferMin: 0,
    priceMillimes: 90_000,
    deposit: { type: "none" },
    active: true,
  },
});

async function auditActions(businessId: string) {
  const snap = await db.collection(`businesses/${businessId}/auditLog`).get();
  return snap.docs.map((d) => d.data() as { action: string; actor: { type: string; uid?: string } });
}

async function findUser(admin: Caller, uid: string): Promise<OperatorUserView | undefined> {
  let pageToken: string | undefined;
  // The Auth emulator keeps the accounts of every test file: look through the pages.
  for (let page = 0; page < 200; page++) {
    const res = await call<{ users: OperatorUserView[]; nextPageToken: string | null }>(admin, {
      type: "operator.listUsers",
      ...(pageToken ? { pageToken } : {}),
    });
    const found = res.users.find((u) => u.uid === uid);
    if (found || !res.nextPageToken) return found;
    pageToken = res.nextPageToken;
  }
  return undefined;
}

describe("operator lists", () => {
  it("lists every business with its owner, team size and subscription", async () => {
    const b = await setupBusiness();
    await addStaffMember(b.businessId);
    const admin = await operator();
    const res = await call<{ businesses: OperatorBusinessView[]; truncated: boolean }>(admin, {
      type: "operator.listBusinesses",
    });
    expect(res.businesses.find((x) => x.businessId === b.businessId)).toEqual({
      businessId: b.businessId,
      name: "Cabinet El Menzah",
      type: "dentist",
      defaultLanguage: "fr",
      phone: null,
      onboarded: false,
      createdAt: new Date(NOW).toISOString(),
      owner: { uid: b.owner.uid, email: b.owner.email },
      members: 2,
      subscription: {
        plan: expect.any(String) as string,
        status: "trialing",
        coveredUntil: expect.any(String) as string,
      },
    });
  });

  it("lists accounts with the businesses they belong to", async () => {
    const b = await setupBusiness();
    const admin = await operator();
    expect(await findUser(admin, b.owner.uid)).toMatchObject({
      uid: b.owner.uid,
      email: b.owner.email,
      providers: ["password"],
      disabled: false,
      operator: false,
      memberships: [{ businessId: b.businessId, role: "owner" }],
    });
    expect(await findUser(admin, admin.uid)).toMatchObject({ operator: true, memberships: [] });
  });

  it("is closed to everyone but operators", async () => {
    const b = await setupBusiness();
    for (const caller of [b.owner, await newUser()]) {
      await expectError(call(caller, { type: "operator.listBusinesses" }), "permission-denied");
      await expectError(call(caller, { type: "operator.listUsers" }), "permission-denied");
      await expectError(call(caller, { type: "support.open", businessId: b.businessId }), "permission-denied");
      await expectError(call(caller, { type: "support.close", businessId: b.businessId }), "permission-denied");
    }
  });
});

describe("a super admin edits a business's details (ADR-0023)", () => {
  const profile = { name: "Cabinet Lac 2", type: "clinic", defaultLanguage: "ar", phone: "+21671123456" } as const;

  it("changes them without opening the business, in its audit log under the operator", async () => {
    const b = await setupBusiness();
    const admin = await operator();
    await expect(call(admin, { type: "operator.updateBusiness", businessId: b.businessId, profile })).resolves.toEqual({
      ok: true,
    });
    expect((await db.doc(`businesses/${b.businessId}`).get()).data()).toMatchObject(profile);
    expect(await auditActions(b.businessId)).toContainEqual(
      expect.objectContaining({ action: "business.update", actor: { type: "operator", uid: admin.uid } }),
    );
    // The list the super admin edits from shows the new details.
    const res = await call<{ businesses: OperatorBusinessView[] }>(admin, { type: "operator.listBusinesses" });
    expect(res.businesses.find((x) => x.businessId === b.businessId)).toMatchObject(profile);
  });

  it("refuses an unknown business, and everyone but super admins", async () => {
    const admin = await operator();
    await expectError(call(admin, { type: "operator.updateBusiness", businessId: "nope", profile }), "not-found");
    const b = await setupBusiness();
    for (const caller of [b.owner, await newUser()]) {
      await expectError(
        call(caller, { type: "operator.updateBusiness", businessId: b.businessId, profile }),
        "permission-denied",
      );
    }
    expect((await db.doc(`businesses/${b.businessId}`).get()).data()).toMatchObject({ name: "Cabinet El Menzah" });
  });
});

describe("support access", () => {
  it("is refused until the operator opens the business", async () => {
    const b = await setupBusiness();
    const admin = await operator();
    await expectError(call(admin, service(b.businessId)), "permission-denied");
    await expectError(book(admin, b, "2026-12-07T10:00"), "permission-denied");
  });

  it("opens for an hour and records the opening", async () => {
    const b = await setupBusiness();
    const admin = await operator();
    expect(await open(admin, b.businessId)).toEqual({ ok: true, expiresAt: new Date(NOW + HOUR).toISOString() });

    const access = (await db.doc(`businesses/${b.businessId}/supportAccess/${admin.uid}`).get()).data();
    expect(Object.keys(access ?? {}).sort()).toEqual(["expireAt", "openedAt"]);
    expect((access?.expireAt as Timestamp).toMillis()).toBe(NOW + HOUR);
    expect(await auditActions(b.businessId)).toContainEqual(
      expect.objectContaining({ action: "support.open", actor: { type: "operator", uid: admin.uid } }),
    );
    await expectError(open(admin, "noSuchBusiness"), "not-found", "not_found");
  });

  it("lets the operator work like the owner, recorded as an operator", async () => {
    const b = await setupBusiness();
    const admin = await operator();
    await open(admin, b.businessId);

    await expect(call(admin, service(b.businessId))).resolves.toHaveProperty("serviceId");
    const { appointmentId } = await book(admin, b, "2026-12-07T10:00");
    const appointment = (await db.doc(`businesses/${b.businessId}/appointments/${appointmentId}`).get()).data();
    expect(appointment).toMatchObject({ status: "confirmed", createdBy: { type: "operator", uid: admin.uid } });

    const byOperator = (await auditActions(b.businessId)).filter((e) => e.actor.type === "operator");
    expect(byOperator.map((e) => e.action).sort()).toEqual([
      "appointment.create",
      "client.create",
      "service.create",
      "support.open",
    ]);
    expect(byOperator.every((e) => e.actor.uid === admin.uid)).toBe(true);
  });

  it("invites to the team and hands the business over on the owner's behalf (ADR-0023)", async () => {
    const b = await setupBusiness();
    const staff = await addStaffMember(b.businessId);
    await auth.setCustomUserClaims(staff.uid, { r: { [b.businessId]: "staff" } });
    const admin = await operator();
    await open(admin, b.businessId);
    const fresh = { ...admin, authTime: Math.floor(NOW / 1000) };

    await call(admin, { type: "invitation.create", businessId: b.businessId, email: null });
    expect((await db.collection(`businesses/${b.businessId}/invitations`).get()).size).toBe(1);

    // Like the owner's own transfer, it needs a fresh sign-in.
    await expectError(
      call(admin, { type: "business.transferOwnership", businessId: b.businessId, uid: staff.uid }),
      "failed-precondition",
      "recent_login_required",
    );
    await call(fresh, { type: "business.transferOwnership", businessId: b.businessId, uid: staff.uid });
    expect((await db.doc(`businesses/${b.businessId}`).get()).get("ownerUid")).toBe(staff.uid);
    const role = async (uid: string): Promise<unknown> =>
      (await db.doc(`businesses/${b.businessId}/members/${uid}`).get()).get("role");
    expect(await role(staff.uid)).toBe("owner");
    expect(await role(b.owner.uid)).toBe("staff");
    expect(await role(admin.uid)).toBeUndefined();
    expect((await auth.getUser(staff.uid)).customClaims?.r).toEqual({ [b.businessId]: "owner" });
    expect((await auth.getUser(b.owner.uid)).customClaims?.r).toEqual({ [b.businessId]: "staff" });
    const audits = await auditActions(b.businessId);
    for (const action of ["invitation.create", "business.transferOwnership"]) {
      expect(audits).toContainEqual(expect.objectContaining({ action, actor: { type: "operator", uid: admin.uid } }));
    }
  });

  it("never hands the business to the super admin or to another super admin (ADR-0023)", async () => {
    const b = await setupBusiness();
    const admin = await operator();
    const other = await operator();
    // Both joined the team (an invitation they created and accepted): support must still not make them owner.
    for (const u of [admin, other]) {
      await db
        .doc(`businesses/${b.businessId}/members/${u.uid}`)
        .set({ role: "staff", email: u.email, createdAt: Timestamp.now() });
      await auth.setCustomUserClaims(u.uid, { pa: true, r: { [b.businessId]: "staff" } });
    }
    await open(admin, b.businessId);
    const fresh = { ...admin, authTime: Math.floor(NOW / 1000) };
    for (const uid of [admin.uid, other.uid]) {
      await expectError(
        call(fresh, { type: "business.transferOwnership", businessId: b.businessId, uid }),
        "failed-precondition",
        "cannot_transfer",
      );
    }
    expect((await db.doc(`businesses/${b.businessId}`).get()).get("ownerUid")).toBe(b.owner.uid);
  });

  it("deletes the business, and keeps a record of it outside the business (ADR-0023)", async () => {
    const b = await setupBusiness();
    const admin = await operator();
    await open(admin, b.businessId);
    const fresh = { ...admin, authTime: Math.floor(NOW / 1000) };
    await expectError(
      call(fresh, { type: "business.delete", businessId: b.businessId, confirmName: "Another name" }),
      "failed-precondition",
      "confirmation_mismatch",
    );
    await call(fresh, { type: "business.delete", businessId: b.businessId, confirmName: "Cabinet El Menzah" });
    expect((await db.doc(`businesses/${b.businessId}`).get()).exists).toBe(false);
    expect((await auth.getUser(b.owner.uid)).customClaims?.r).toEqual({});
    const records = await db.collection("operatorAudit").where("target.id", "==", b.businessId).get();
    expect(records.docs.map((d) => d.data())).toEqual([
      expect.objectContaining({
        actor: { type: "operator", uid: admin.uid },
        action: "business.delete",
        target: { type: "business", id: b.businessId },
      }),
    ]);
  });

  it("still leaves a member's notification preferences to them", async () => {
    const b = await setupBusiness();
    const admin = await operator();
    await open(admin, b.businessId);
    await expectError(
      call(admin, {
        type: "member.setNotifications",
        businessId: b.businessId,
        notifications: { attention: false, bookings: false },
      }),
      "permission-denied",
    );
  });

  it("opens one business only", async () => {
    const a = await setupBusiness();
    const other = await setupBusiness();
    const admin = await operator();
    await open(admin, a.businessId);
    await expectError(call(admin, service(other.businessId)), "permission-denied");
    // Another operator has not opened it.
    await expectError(call(await operator(), service(a.businessId)), "permission-denied");
  });

  it("ends after an hour, and opening again starts the hour over", async () => {
    const b = await setupBusiness();
    const admin = await operator();
    const d = makeDeps();
    await open(admin, b.businessId, d);

    d.setNow(NOW + HOUR - 1);
    await expect(call(admin, service(b.businessId), d)).resolves.toHaveProperty("serviceId");
    d.setNow(NOW + HOUR);
    await expectError(call(admin, service(b.businessId), d), "permission-denied");

    expect(await open(admin, b.businessId, d)).toEqual({ ok: true, expiresAt: new Date(NOW + 2 * HOUR).toISOString() });
    await expect(call(admin, service(b.businessId), d)).resolves.toHaveProperty("serviceId");
  });

  it("ends when the operator leaves", async () => {
    const b = await setupBusiness();
    const admin = await operator();
    await open(admin, b.businessId);
    expect(await call(admin, { type: "support.close", businessId: b.businessId })).toEqual({ ok: true });
    expect((await db.doc(`businesses/${b.businessId}/supportAccess/${admin.uid}`).get()).exists).toBe(false);
    await expectError(call(admin, service(b.businessId)), "permission-denied");

    // Leaving twice changes nothing and writes no second entry.
    await call(admin, { type: "support.close", businessId: b.businessId });
    expect((await auditActions(b.businessId)).filter((e) => e.action === "support.close")).toHaveLength(1);
  });

  it("ends at once when the operator role is revoked", async () => {
    const b = await setupBusiness();
    const admin = await operator();
    await open(admin, b.businessId);
    await db.doc(`platformAdmins/${admin.uid}`).delete();
    await expectError(call(admin, service(b.businessId)), "permission-denied");
    await expectError(open(admin, b.businessId), "permission-denied");
  });

  it("gives an operator who is staff of the business the owner's commands only while it is open", async () => {
    const b = await setupBusiness();
    const staff = await addStaffMember(b.businessId);
    await db.doc(`platformAdmins/${staff.uid}`).set({ email: staff.email, createdAt: Timestamp.now() });
    await expectError(call(staff, service(b.businessId)), "permission-denied");

    await open(staff, b.businessId);
    await expect(call(staff, service(b.businessId))).resolves.toHaveProperty("serviceId");
    // What their own role allows is still done as a member.
    const { appointmentId } = await book(staff, b, "2026-12-07T11:00");
    expect((await db.doc(`businesses/${b.businessId}/appointments/${appointmentId}`).get()).get("createdBy")).toEqual({
      type: "member",
      uid: staff.uid,
    });
  });
});
