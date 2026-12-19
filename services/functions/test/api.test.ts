// Integration tests for the command API against the Firestore + Auth emulators (run via `pnpm test`).
import { randomUUID } from "node:crypto";
import type { Timestamp } from "firebase-admin/firestore";
import { beforeAll, describe, expect, it } from "vitest";
import { AUDIT_RETENTION_DAYS } from "@rdvia/shared";
import { dispatch } from "../src/dispatch.js";
import { checkHealth } from "../src/health.js";
import type { Logger } from "../src/log.js";
import {
  addStaffMember,
  auth,
  book,
  call,
  client,
  db,
  deps,
  expectError,
  isoAt,
  makeDeps,
  newUser,
  NOW,
  setupBusiness,
  TZ,
} from "./helpers.js";

describe("authentication and validation", () => {
  it("rejects anonymous callers", async () => {
    await expectError(call(null, { type: "business.create", profile: {} }), "unauthenticated");
  });
  it("rejects malformed commands without echoing values", async () => {
    const user = await newUser();
    const err = await expectError(
      call(user, { type: "service.upsert", businessId: "b", service: { durationMin: 7 } }),
      "invalid-argument",
    );
    expect(JSON.stringify(err.details)).toContain("issues");
  });
});

describe("rate limits", () => {
  const d = {
    ...makeDeps(),
    rateLimits: { default: { limit: 3, windowSec: 60 }, "business.create": { limit: 1, windowSec: 3600 } },
  };
  const warnings: { message: string; fields: Record<string, unknown> | undefined }[] = [];
  const capture: Logger = {
    debug: () => undefined,
    info: () => undefined,
    error: () => undefined,
    warn: (message, fields) => {
      warnings.push({ message, fields });
    },
    with: () => capture,
  };
  const send = (caller: Awaited<ReturnType<typeof newUser>>, data: unknown) =>
    dispatch(d, caller, data, randomUUID(), capture);
  const denied = { type: "exception.delete", businessId: "not-mine", exceptionId: "x" };

  it("counts every authenticated command, then refuses with resource-exhausted until the next window", async () => {
    d.setNow(NOW);
    const user = await newUser();
    for (let i = 0; i < 3; i++) await expectError(send(user, denied), "permission-denied");
    const err = await expectError(send(user, denied), "resource-exhausted");
    expect((err.details as { retryAfterSec: number }).retryAfterSec).toBeGreaterThan(0);
    expect(warnings.filter((w) => w.message === "rate limited")).toHaveLength(1);

    // Another user has their own budget.
    await expectError(send(await newUser(), denied), "permission-denied");

    d.setNow(NOW + 60_000);
    await expectError(send(user, denied), "permission-denied");
  });

  it("gives sensitive commands their own budget", async () => {
    d.setNow(NOW);
    const user = await newUser();
    const create = { type: "business.create", profile: { name: "Limited", type: "salon", defaultLanguage: "fr" } };
    await send(user, create);
    await expectError(send(user, create), "resource-exhausted");
    await expectError(send(user, denied), "permission-denied");
  });

  it("does not count rejected anonymous or malformed calls", async () => {
    d.setNow(NOW);
    const user = await newUser();
    for (let i = 0; i < 5; i++) await expectError(send(user, { type: "nope" }), "invalid-argument");
    await expectError(send(user, denied), "permission-denied");
  });

  it("counts commands sent at the same moment once each, and never lets more than the budget through", async () => {
    d.setNow(NOW);
    const user = await newUser();
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, () =>
        send(user, denied).then(
          () => "ok",
          (err: unknown) => (err as { code: string }).code,
        ),
      ),
    );
    // Within the budget a command reaches the permission check; beyond it, it is refused before that.
    expect(outcomes.filter((code) => code === "permission-denied").length).toBeLessThanOrEqual(3);
    expect(outcomes.filter((code) => code === "resource-exhausted").length).toBeGreaterThanOrEqual(5);
    const counters = await db.collection("rateLimits").where("uid", "==", user.uid).get();
    expect(counters.docs.map((doc) => doc.get("count") as number)).toEqual([8]);
  });

  it("stores one expiring counter per user, bucket and window", async () => {
    d.setNow(NOW);
    const user = await newUser();
    await expectError(send(user, denied), "permission-denied");
    await expectError(send(user, denied), "permission-denied");
    const counters = await db.collection("rateLimits").where("uid", "==", user.uid).get();
    expect(counters.size).toBe(1);
    const counter = counters.docs[0]?.data() as { bucket: string; count: number; expireAt: Timestamp };
    expect(counter).toMatchObject({ bucket: "default", count: 2 });
    expect(counter.expireAt.toMillis()).toBeGreaterThan(NOW + 60_000);
  });
});

describe("business.create", () => {
  let b: Awaited<ReturnType<typeof setupBusiness>>;
  beforeAll(async () => {
    b = await setupBusiness();
  });

  it("creates the business, the owner membership, an audit entry and the role claim", async () => {
    const business = (await db.doc(`businesses/${b.businessId}`).get()).data();
    expect(business).toMatchObject({ name: "Cabinet El Menzah", type: "dentist", timezone: TZ, onboarded: false });
    const member = (await db.doc(`businesses/${b.businessId}/members/${b.owner.uid}`).get()).data();
    expect(member).toMatchObject({ role: "owner" });
    const user = await auth.getUser(b.owner.uid);
    expect(user.customClaims).toEqual({ r: { [b.businessId]: "owner" } });
    const audits = await db
      .collection(`businesses/${b.businessId}/auditLog`)
      .where("action", "==", "business.create")
      .get();
    expect(audits.size).toBe(1);
    expect(audits.docs[0]?.data()).toMatchObject({ actor: { type: "member", uid: b.owner.uid } });
    const entry = audits.docs[0]?.data() as { at: Timestamp; expireAt: Timestamp };
    expect(entry.expireAt.toMillis() - entry.at.toMillis()).toBe(AUDIT_RETENTION_DAYS * 24 * 3600 * 1000);
  });

  it("keeps claims for other businesses when creating another", async () => {
    const { businessId } = await call<{ businessId: string }>(b.owner, {
      type: "business.create",
      profile: { name: "Second", type: "salon", defaultLanguage: "ar" },
    });
    const user = await auth.getUser(b.owner.uid);
    expect(user.customClaims).toEqual({ r: { [b.businessId]: "owner", [businessId]: "owner" } });
  });

  it("limits the number of businesses per account", async () => {
    const user = await newUser();
    for (let i = 0; i < 5; i++) {
      await call(user, {
        type: "business.create",
        profile: { name: `B${String(i)}`, type: "gym", defaultLanguage: "en" },
      });
    }
    await expectError(
      call(user, { type: "business.create", profile: { name: "Too many", type: "gym", defaultLanguage: "en" } }),
      "resource-exhausted",
    );
  });
});

describe("tenant isolation and roles", () => {
  it("denies non-members, without revealing whether the business exists", async () => {
    const b = await setupBusiness();
    const stranger = await newUser();
    const cmd = { type: "availability.get", businessId: b.businessId, serviceId: b.serviceId, date: "2026-12-07" };
    await expectError(call(stranger, cmd), "permission-denied");
    await expectError(call(stranger, { ...cmd, businessId: "doesNotExist" }), "permission-denied");
  });

  it("lets staff book but not configure", async () => {
    const b = await setupBusiness();
    const staff = await addStaffMember(b.businessId);
    await expect(book(staff, b, "2026-12-07T09:00")).resolves.toHaveProperty("appointmentId");
    await expectError(
      call(staff, { type: "business.setOpeningHours", businessId: b.businessId, openingHours: {} }),
      "permission-denied",
    );
    await expectError(
      call(staff, { type: "client.delete", businessId: b.businessId, clientId: "x" }),
      "permission-denied",
    );
  });
});

describe("business details", () => {
  it("lets the owner change them, in the audit log, and refuses staff and outsiders", async () => {
    const b = await setupBusiness();
    const profile = { name: "Cabinet Lac 2", type: "clinic", defaultLanguage: "ar", phone: "+21671123456" } as const;
    await expect(call(b.owner, { type: "business.update", businessId: b.businessId, profile })).resolves.toEqual({
      ok: true,
    });
    expect((await db.doc(`businesses/${b.businessId}`).get()).data()).toMatchObject(profile);
    const audits = await db
      .collection(`businesses/${b.businessId}/auditLog`)
      .where("action", "==", "business.update")
      .get();
    expect(audits.docs.map((d) => d.data())).toContainEqual(
      expect.objectContaining({ actor: { type: "member", uid: b.owner.uid } }),
    );
    // Leaving the phone out clears it.
    const { phone: _phone, ...withoutPhone } = profile;
    await call(b.owner, { type: "business.update", businessId: b.businessId, profile: withoutPhone });
    expect((await db.doc(`businesses/${b.businessId}`).get()).get("phone")).toBeNull();
    for (const caller of [await addStaffMember(b.businessId), await newUser()]) {
      await expectError(
        call(caller, { type: "business.update", businessId: b.businessId, profile: { ...profile, name: "Taken" } }),
        "permission-denied",
      );
    }
    expect((await db.doc(`businesses/${b.businessId}`).get()).get("name")).toBe("Cabinet Lac 2");
  });
});

describe("configuration", () => {
  it("rejects staff linked to unknown services and updates of missing documents", async () => {
    const b = await setupBusiness();
    await expectError(
      call(b.owner, {
        type: "staff.upsert",
        businessId: b.businessId,
        staff: { name: "X", serviceIds: ["nope"], hours: null, active: true },
      }),
      "invalid-argument",
    );
    await expectError(
      call(b.owner, {
        type: "exception.delete",
        businessId: b.businessId,
        exceptionId: "missing",
      }),
      "not-found",
    );
  });

  it("completes onboarding only with an active service and staff member", async () => {
    const owner = await newUser();
    const { businessId } = await call<{ businessId: string }>(owner, {
      type: "business.create",
      profile: { name: "Empty", type: "salon", defaultLanguage: "fr" },
    });
    await expectError(call(owner, { type: "business.completeOnboarding", businessId }), "failed-precondition");
    const b = await setupBusiness();
    await call(b.owner, { type: "business.completeOnboarding", businessId: b.businessId });
    expect((await db.doc(`businesses/${b.businessId}`).get()).get("onboarded")).toBe(true);
  });

  it("applies exceptions and opening hours to availability", async () => {
    const b = await setupBusiness();
    const avail = () =>
      call<{ slots: { startAt: string }[] }>(b.owner, {
        type: "availability.get",
        businessId: b.businessId,
        serviceId: b.serviceId,
        date: "2026-12-07",
      });
    expect((await avail()).slots[0]?.startAt).toBe(isoAt("2026-12-07T09:00"));

    const { exceptionId } = await call<{ exceptionId: string }>(b.owner, {
      type: "exception.upsert",
      businessId: b.businessId,
      exception: { label: "Holiday", from: "2026-12-07", to: "2026-12-07", closed: true, intervals: [] },
    });
    expect((await avail()).slots).toEqual([]);

    await call(b.owner, { type: "exception.delete", businessId: b.businessId, exceptionId });
    await call(b.owner, {
      type: "business.setOpeningHours",
      businessId: b.businessId,
      openingHours: { "1": [{ start: "14:00", end: "15:00" }] },
    });
    expect((await avail()).slots.map((s) => s.startAt)).toEqual([
      isoAt("2026-12-07T14:00"),
      isoAt("2026-12-07T14:15"),
      isoAt("2026-12-07T14:30"),
    ]);
  });
});

describe("appointments", () => {
  it("books, holds slot locks, reuses the client by phone, and hides the slot from availability", async () => {
    const b = await setupBusiness();
    const first = await book(b.owner, b, "2026-12-07T09:00");
    const appt = (await db.doc(`businesses/${b.businessId}/appointments/${first.appointmentId}`).get()).data();
    expect(appt).toMatchObject({
      status: "confirmed",
      channel: "dashboard",
      clientName: "Sami",
      reasonCategory: "cleaning",
    });
    expect(appt?.lockIds).toHaveLength(8); // 30 min + 10 min buffer
    const locks = await db.collection(`businesses/${b.businessId}/slotLocks`).get();
    expect(locks.size).toBe(8);

    const second = await book(b.owner, b, "2026-12-07T11:00");
    expect(second.clientId).toBe(first.clientId);
    const clients = await db.collection(`businesses/${b.businessId}/clients`).get();
    expect(clients.size).toBe(1);

    const { slots } = await call<{ slots: { startAt: string }[] }>(b.owner, {
      type: "availability.get",
      businessId: b.businessId,
      serviceId: b.serviceId,
      date: "2026-12-07",
    });
    const starts = slots.map((s) => s.startAt);
    expect(starts).not.toContain(isoAt("2026-12-07T09:00"));
    expect(starts).not.toContain(isoAt("2026-12-07T09:30")); // 09:30 overlaps 09:00–09:40
    expect(starts).toContain(isoAt("2026-12-07T09:45"));
  });

  it("rejects overlaps (including the buffer), closed days, and invalid reasons", async () => {
    const b = await setupBusiness();
    await book(b.owner, b, "2026-12-07T10:00");
    await expectError(book(b.owner, b, "2026-12-07T10:35", "+21620000001"), "failed-precondition", "slot_unavailable");
    await expectError(book(b.owner, b, "2026-12-06T07:00"), "failed-precondition", "too_soon");
    await expectError(book(b.owner, b, "2026-12-13T10:00"), "failed-precondition", "closed");
    await expectError(book(b.owner, b, "2026-12-07T12:45"), "failed-precondition", "outside_hours");
    await expectError(
      call(b.owner, {
        type: "appointment.create",
        businessId: b.businessId,
        serviceId: b.serviceId,
        staffId: b.staffId,
        startAt: isoAt("2026-12-07T15:00"),
        reasonCategory: "haircut",
        client,
      }),
      "failed-precondition",
      "invalid_reason",
    );
  });

  it("lets exactly one of two concurrent bookings for the same slot win", async () => {
    const b = await setupBusiness();
    const results = await Promise.allSettled([
      book(b.owner, b, "2026-12-07T15:00", "+21620000002"),
      book(b.owner, b, "2026-12-07T15:05", "+21620000003"),
      book(b.owner, b, "2026-12-07T15:10", "+21620000004"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const active = await db
      .collection(`businesses/${b.businessId}/appointments`)
      .where("status", "==", "confirmed")
      .get();
    expect(active.size).toBe(1);
  });

  it("frees the slot on cancel and enforces status transitions", async () => {
    const b = await setupBusiness();
    const { appointmentId } = await book(b.owner, b, "2026-12-07T16:00");
    const setStatus = (status: string) =>
      call(b.owner, { type: "appointment.setStatus", businessId: b.businessId, appointmentId, status });

    await setStatus("cancelled");
    expect((await db.collection(`businesses/${b.businessId}/slotLocks`).get()).size).toBe(0);
    await expectError(setStatus("confirmed"), "failed-precondition", "invalid_transition");
    await expect(book(b.owner, b, "2026-12-07T16:00", "+21620000005")).resolves.toHaveProperty("appointmentId");

    const other = await book(b.owner, b, "2026-12-07T17:00", "+21620000006");
    await call(b.owner, {
      type: "appointment.setStatus",
      businessId: b.businessId,
      appointmentId: other.appointmentId,
      status: "no_show",
    });
    const audits = await db
      .collection(`businesses/${b.businessId}/auditLog`)
      .where("action", "==", "appointment.no_show")
      .get();
    expect(audits.size).toBe(1);
    await expectError(
      call(b.owner, {
        type: "appointment.setStatus",
        businessId: b.businessId,
        appointmentId: "missing",
        status: "cancelled",
      }),
      "not-found",
      "not_found",
    );
  });
});

describe("client data rights", () => {
  it("exports everything stored about a client, then deletes and anonymises", async () => {
    const b = await setupBusiness();
    const { clientId, appointmentId } = await book(b.owner, b, "2026-12-07T09:00");
    await book(b.owner, b, "2026-12-07T11:00");

    const exported = await call<{ client: Record<string, unknown>; appointments: unknown[] }>(b.owner, {
      type: "client.export",
      businessId: b.businessId,
      clientId,
    });
    expect(exported.client).toMatchObject({ id: clientId, phone: client.phone, name: "Sami" });
    expect(typeof (exported.client.createdAt as string)).toBe("string");
    expect(exported.appointments).toHaveLength(2);

    const deleted = await call<{ appointmentsAnonymised: number }>(b.owner, {
      type: "client.delete",
      businessId: b.businessId,
      clientId,
    });
    expect(deleted.appointmentsAnonymised).toBe(2);
    expect((await db.doc(`businesses/${b.businessId}/clients/${clientId}`).get()).exists).toBe(false);
    const appt = (await db.doc(`businesses/${b.businessId}/appointments/${appointmentId}`).get()).data();
    expect(appt).toMatchObject({ clientId: "deleted", clientName: null });
    await expectError(call(b.owner, { type: "client.export", businessId: b.businessId, clientId }), "not-found");
  });
});

describe("health", () => {
  it("reports ok when Firestore answers", async () => {
    const report = await checkHealth(deps, "test");
    expect(report).toMatchObject({ status: "ok", version: "test", checks: { firestore: { status: "ok" } } });
  });
});
