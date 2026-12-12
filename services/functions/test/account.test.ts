// Account and business lifecycle (ADR-0014): transfer, business deletion, self-service account deletion.
import { randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import { RECENT_SIGN_IN_MS } from "@rdvia/shared";
import type { Caller } from "../src/deps.js";
import {
  addStaffMember,
  auth,
  book,
  call,
  db,
  deps,
  expectError,
  linkWhatsApp,
  newUser,
  setupBusiness,
} from "./helpers.js";

/** The caller as just signed in (ID token `auth_time` = now). */
const fresh = (c: Caller): Caller => ({ ...c, authTime: Math.floor(deps.now() / 1000) });
const stale = (c: Caller): Caller => ({ ...c, authTime: Math.floor((deps.now() - RECENT_SIGN_IN_MS) / 1000) - 1 });

async function joinByInvitation(businessId: string, owner: Caller) {
  const user = await newUser();
  const inv = await call<{ invitationId: string; token: string }>(owner, {
    type: "invitation.create",
    businessId,
    email: user.email,
  });
  await call(user, {
    type: "invitation.accept",
    invitation: { businessId, invitationId: inv.invitationId },
    token: inv.token,
  });
  return { user, invitationId: inv.invitationId };
}

const auditActions = async (businessId: string) =>
  (await db.collection(`businesses/${businessId}/auditLog`).get()).docs.map((d) => d.get("action") as string);

const userExists = (uid: string) =>
  auth.getUser(uid).then(
    () => true,
    () => false,
  );

describe("account.delete", () => {
  it("needs a recent sign-in", async () => {
    const s = await setupBusiness();
    const staff = await addStaffMember(s.businessId);
    await expectError(call(staff, { type: "account.delete" }), "failed-precondition", "recent_login_required");
    await expectError(call(stale(staff), { type: "account.delete" }), "failed-precondition", "recent_login_required");
    expect(await userExists(staff.uid)).toBe(true);
  });

  it("is refused while the caller owns a business", async () => {
    const s = await setupBusiness();
    await expectError(call(fresh(s.owner), { type: "account.delete" }), "failed-precondition", "owner_of_business");
    expect(await userExists(s.owner.uid)).toBe(true);
  });

  it("removes a staff member from every business, their devices and their sign-in", async () => {
    const s = await setupBusiness();
    const { user, invitationId } = await joinByInvitation(s.businessId, s.owner);
    const device = db.collection("pushDevices").doc(randomUUID());
    await device.set({ uid: user.uid, token: "ExponentPushToken[x]", platform: "android", language: "fr" });

    expect(await call(fresh(user), { type: "account.delete" })).toEqual({ ok: true, businessesLeft: 1 });

    expect((await db.doc(`businesses/${s.businessId}/members/${user.uid}`).get()).exists).toBe(false);
    const inv = (await db.doc(`businesses/${s.businessId}/invitations/${invitationId}`).get()).data();
    expect(inv).toMatchObject({ status: "accepted", acceptedBy: user.uid, email: null });
    expect((await device.get()).exists).toBe(false);
    expect(await userExists(user.uid)).toBe(false);
    expect(await auditActions(s.businessId)).toContain("member.leave");
  });
});

describe("business.transferOwnership", () => {
  it("hands the business to a staff member and keeps the old owner as staff", async () => {
    const s = await setupBusiness();
    const staff = await addStaffMember(s.businessId);
    const outsider = await newUser();
    const transfer = (who: Caller, uid: string) =>
      call(who, { type: "business.transferOwnership", businessId: s.businessId, uid });

    await expectError(transfer(staff, staff.uid), "permission-denied");
    await expectError(transfer(s.owner, staff.uid), "failed-precondition", "recent_login_required");
    await expectError(transfer(fresh(s.owner), outsider.uid), "failed-precondition", "cannot_transfer");
    await expectError(transfer(fresh(s.owner), s.owner.uid), "failed-precondition", "cannot_transfer");

    expect(await transfer(fresh(s.owner), staff.uid)).toEqual({ ok: true });
    expect((await db.doc(`businesses/${s.businessId}`).get()).get("ownerUid")).toBe(staff.uid);
    expect((await db.doc(`businesses/${s.businessId}/members/${staff.uid}`).get()).get("role")).toBe("owner");
    expect((await db.doc(`businesses/${s.businessId}/members/${s.owner.uid}`).get()).get("role")).toBe("staff");
    expect((await auth.getUser(staff.uid)).customClaims).toEqual({ r: { [s.businessId]: "owner" } });
    expect((await auth.getUser(s.owner.uid)).customClaims).toEqual({ r: { [s.businessId]: "staff" } });
    expect(await auditActions(s.businessId)).toContain("business.transferOwnership");

    // The former owner lost owner rights, and can now leave by deleting their account.
    await expectError(
      call(s.owner, { type: "member.remove", businessId: s.businessId, uid: staff.uid }),
      "permission-denied",
    );
    expect(await call(fresh(s.owner), { type: "account.delete" })).toEqual({ ok: true, businessesLeft: 1 });
  });
});

describe("business.delete", () => {
  it("deletes the business with its data, routing and recordings, then lets the owner delete their account", async () => {
    const s = await setupBusiness();
    const staff = await addStaffMember(s.businessId);
    await auth.setCustomUserClaims(staff.uid, { r: { [s.businessId]: "staff" } });
    const phoneNumberId = await linkWhatsApp(s.businessId);
    await book(s.owner, s, "2026-12-07T09:00");
    const callId = randomUUID();
    await db.doc(`businesses/${s.businessId}/calls/${callId}`).set({
      recordingPath: `recordings/${s.businessId}/${callId}.ogg`,
      createdAt: Timestamp.now(),
    });
    await db.doc(`voiceCalls/${callId}`).set({ businessId: s.businessId });
    const other = await setupBusiness();
    const otherRoute = await linkWhatsApp(other.businessId);

    const del = (who: Caller, confirmName: string) =>
      call(who, { type: "business.delete", businessId: s.businessId, confirmName });
    await expectError(del(fresh(staff), "Cabinet El Menzah"), "permission-denied");
    await expectError(del(s.owner, "Cabinet El Menzah"), "failed-precondition", "recent_login_required");
    await expectError(del(fresh(s.owner), "Cabinet"), "failed-precondition", "confirmation_mismatch");

    expect(await del(fresh(s.owner), "  cabinet el menzah ")).toEqual({ ok: true, members: 2 });

    const business = db.doc(`businesses/${s.businessId}`);
    expect((await business.get()).exists).toBe(false);
    expect((await business.listCollections()).length).toBe(0);
    expect((await db.doc(`whatsappNumbers/${phoneNumberId}`).get()).exists).toBe(false);
    expect((await db.doc(`voiceCalls/${callId}`).get()).exists).toBe(false);
    expect(deps.recordings()?.constructor.name).toBe("FakeRecordings");
    expect((deps.recordings() as unknown as { deleted: string[] }).deleted).toContain(
      `recordings/${s.businessId}/${callId}.ogg`,
    );
    expect((await auth.getUser(staff.uid)).customClaims).toEqual({ r: {} });
    expect((await auth.getUser(s.owner.uid)).customClaims).toEqual({ r: {} });
    await expectError(
      call(staff, { type: "availability.get", businessId: s.businessId, serviceId: s.serviceId, date: "2026-12-07" }),
      "permission-denied",
    );

    // Other businesses are untouched.
    expect((await db.doc(`businesses/${other.businessId}`).get()).exists).toBe(true);
    expect((await db.doc(`whatsappNumbers/${otherRoute}`).get()).exists).toBe(true);

    expect(await call(fresh(s.owner), { type: "account.delete" })).toEqual({ ok: true, businessesLeft: 0 });
    expect(await userExists(s.owner.uid)).toBe(false);
  });
});
