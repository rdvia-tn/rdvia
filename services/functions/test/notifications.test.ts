// In-app notifications (ADR-0024): every change the team or the owner is told about is written with its audit entry,
// and Rdvia's super admins are told about new accounts, businesses, payments and waitlist sign-ups. Ids and
// non-personal values only.
import { randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import type { NotificationRecord, OperatorNotificationRecord } from "@rdvia/shared";
import type { Caller } from "../src/deps.js";
import { reschedule } from "../src/domain/booking.js";
import { onWaitlistSignup } from "../src/notifications.js";
import { addStaffMember, at, auth, book, call, client, db, deps, newUser, setupBusiness, silent } from "./helpers.js";

type Stored = NotificationRecord<Timestamp> & { id: string };
type OperatorStored = OperatorNotificationRecord<Timestamp> & { id: string };

const notifications = async (businessId: string): Promise<Stored[]> =>
  (await db.collection(`businesses/${businessId}/notifications`).get()).docs.map((d) => ({
    ...(d.data() as NotificationRecord<Timestamp>),
    id: d.id,
  }));

const byAction = async (businessId: string, action: string) =>
  (await notifications(businessId)).filter((n) => n.action === action);

const operatorNotices = async (field: "target.id" | "business.id", id: string): Promise<OperatorStored[]> =>
  (await db.collection("operatorNotifications").where(field, "==", id).get()).docs.map((d) => ({
    ...(d.data() as OperatorNotificationRecord<Timestamp>),
    id: d.id,
  }));

const fresh = (c: Caller): Caller => ({ ...c, authTime: Math.floor(deps.now() / 1000) });

async function superAdmin(): Promise<Caller> {
  const admin = await newUser();
  await db.doc(`platformAdmins/${admin.uid}`).set({ email: admin.email, createdAt: Timestamp.now() });
  await auth.setCustomUserClaims(admin.uid, { pa: true });
  return admin;
}

describe("business notifications", () => {
  it("tell the whole team about a booking made in the dashboard, with no name or phone", async () => {
    const s = await setupBusiness();
    const { appointmentId, clientId } = await book(s.owner, s, "2026-12-07T10:00");

    const [booked] = await byAction(s.businessId, "appointment.create");
    expect(booked).toMatchObject({
      actor: { type: "member", uid: s.owner.uid },
      target: { type: "appointment", id: appointmentId },
      audience: "team",
      details: { serviceId: s.serviceId, staffId: s.staffId, startAt: at("2026-12-07T10:00"), clientId },
    });
    expect(booked?.expireAt.toMillis()).toBe(deps.now() + 30 * 24 * 3_600_000);
    const text = JSON.stringify(booked);
    expect(text).not.toContain(client.name);
    expect(text).not.toContain(client.phone);

    // Same id as the audit entry it goes with.
    const audit = await db.doc(`businesses/${s.businessId}/auditLog/${booked?.id ?? ""}`).get();
    expect(audit.get("action")).toBe("appointment.create");
  });

  it("follow the booking: moved, then cancelled", async () => {
    const s = await setupBusiness();
    const staff = await addStaffMember(s.businessId);
    const { appointmentId } = await book(s.owner, s, "2026-12-07T10:00");
    // The assistant moves bookings for clients (the dashboard has no command for it).
    await reschedule({ ...deps, actor: { type: "ai" }, correlationId: randomUUID(), log: silent }, s.businessId, {
      appointmentId,
      start: at("2026-12-07T11:00"),
      staffId: null,
      applyClientLimits: false,
    });
    await call(staff, { type: "appointment.setStatus", businessId: s.businessId, appointmentId, status: "cancelled" });

    const [moved] = await byAction(s.businessId, "appointment.reschedule");
    expect(moved).toMatchObject({
      actor: { type: "ai" },
      audience: "team",
      details: { startAt: at("2026-12-07T11:00"), staffId: s.staffId, serviceId: s.serviceId },
    });
    const [cancelled] = await byAction(s.businessId, "appointment.cancelled");
    expect(cancelled).toMatchObject({
      actor: { type: "member", uid: staff.uid },
      target: { id: appointmentId },
      audience: "team",
    });
  });

  it("keep settings and billing for the owner, and leave plumbing out", async () => {
    const s = await setupBusiness();
    await book(s.owner, s, "2026-12-07T10:00");
    const all = await notifications(s.businessId);

    expect(all.find((n) => n.action === "service.create")?.audience).toBe("owners");
    expect(all.find((n) => n.action === "staff.create")?.audience).toBe("owners");
    expect(all.find((n) => n.action === "business.create")?.audience).toBe("owners");
    // The new client comes with the booking: no notification of its own.
    expect(all.some((n) => (n.action as string) === "client.create")).toBe(false);
    const audits = (await db.collection(`businesses/${s.businessId}/auditLog`).get()).size;
    expect(all.length).toBeLessThan(audits);
  });

  it("tell the team when someone joins by invitation, and super admins with the business's name", async () => {
    const s = await setupBusiness();
    const user = await newUser({ approved: false });
    const inv = await call<{ invitationId: string; token: string }>(s.owner, {
      type: "invitation.create",
      businessId: s.businessId,
      email: user.email,
    });
    await call(user, {
      type: "invitation.accept",
      invitation: { businessId: s.businessId, invitationId: inv.invitationId },
      token: inv.token,
    });

    expect(await byAction(s.businessId, "invitation.create")).toMatchObject([{ audience: "owners" }]);
    expect(await byAction(s.businessId, "member.add")).toMatchObject([
      { actor: { type: "member", uid: user.uid }, target: { type: "member", id: user.uid }, audience: "team" },
    ]);
    expect(await operatorNotices("target.id", user.uid)).toMatchObject([
      {
        action: "member.add",
        actor: { type: "user", uid: user.uid },
        business: { id: s.businessId, name: "Cabinet El Menzah" },
      },
    ]);
  });

  it("go with the business when it is deleted; super admins keep a line about it", async () => {
    const s = await setupBusiness();
    await book(s.owner, s, "2026-12-07T10:00");
    await call(fresh(s.owner), { type: "business.delete", businessId: s.businessId, confirmName: "Cabinet El Menzah" });

    expect(await notifications(s.businessId)).toEqual([]);
    const notices = await operatorNotices("business.id", s.businessId);
    expect(notices.map((n) => n.action).sort()).toEqual(["business.create", "business.delete"]);
    expect(notices.find((n) => n.action === "business.delete")).toMatchObject({
      actor: { type: "user", uid: s.owner.uid },
      business: { id: s.businessId, name: "Cabinet El Menzah" },
    });
  });
});

describe("super admin notifications", () => {
  it("say once that a new account waits for approval, then who decided", async () => {
    const user = await newUser({ approved: false });
    await call(user, { type: "account.requestAccess" });
    await call(user, { type: "account.requestAccess" });
    const asked = await operatorNotices("target.id", user.uid);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      action: "account.request",
      actor: { type: "user", uid: user.uid },
      target: { type: "account", id: user.uid },
      business: null,
    });
    // No email address: the Super admin page reads it from Firebase Auth.
    expect(JSON.stringify(asked[0])).not.toContain(user.email ?? "@");

    const admin = await superAdmin();
    await call(admin, { type: "accountRequest.decide", uid: user.uid, decision: "approve" });
    await call(admin, { type: "accountRequest.decide", uid: user.uid, decision: "approve" });
    const decided = (await operatorNotices("target.id", user.uid)).filter((n) => n.action === "account.approved");
    expect(decided).toMatchObject([{ actor: { type: "operator", uid: admin.uid } }]);
  });

  it("say when a business is created, with its name", async () => {
    const s = await setupBusiness();
    expect(await operatorNotices("business.id", s.businessId)).toMatchObject([
      {
        action: "business.create",
        actor: { type: "user", uid: s.owner.uid },
        target: { type: "business", id: s.businessId },
        business: { id: s.businessId, name: "Cabinet El Menzah" },
      },
    ]);
  });

  it("say what another super admin did to an account", async () => {
    const admin = await superAdmin();
    const someone = await newUser();
    await call(fresh(admin), { type: "operator.setAccountDisabled", uid: someone.uid, disabled: true });
    expect(await operatorNotices("target.id", someone.uid)).toMatchObject([
      { action: "account.disable", actor: { type: "operator", uid: admin.uid }, target: { type: "account" } },
    ]);
  });

  it("say what kind of business joined the waitlist, once per trigger event, never its number", async () => {
    const event = { id: randomUUID() };
    const signup = { whatsapp: "+21620999888", business_type: "salon", business_name: "Salon Yasmine", email: "" };
    const id = await onWaitlistSignup(deps, event, signup, silent);
    await onWaitlistSignup(deps, event, signup, silent);
    if (!id) throw new Error("not notified");

    const snap = await db.collection("operatorNotifications").where("target.id", "==", id).get();
    expect(snap.size).toBe(1);
    expect(snap.docs[0]?.data()).toMatchObject({
      action: "waitlist.signup",
      actor: { type: "visitor" },
      target: { type: "waitlist", id },
      businessType: "salon",
      business: null,
    });
    const text = JSON.stringify(snap.docs[0]?.data());
    expect(text).not.toContain(signup.whatsapp);
    expect(text).not.toContain(signup.business_name);

    expect(await onWaitlistSignup(deps, { id: randomUUID() }, undefined, silent)).toBeNull();
    const odd = await onWaitlistSignup(deps, { id: randomUUID() }, { business_type: "bakery" }, silent);
    expect((await db.doc(`operatorNotifications/${odd ?? ""}`).get()).get("businessType")).toBeNull();
  });
});
