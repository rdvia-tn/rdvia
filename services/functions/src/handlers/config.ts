import { HttpsError } from "firebase-functions/https";
import { Timestamp } from "firebase-admin/firestore";
import type { Command, ExceptionRecord, ServiceRecord, StaffRecord } from "@rdvia/shared";
import { audit } from "../audit.js";
import type { Ctx } from "../deps.js";
import { paths } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

export async function upsertService(ctx: Ctx, cmd: Cmd<"service.upsert">) {
  const p = paths(ctx.db, cmd.businessId);
  const serviceId = cmd.serviceId ?? ctx.newId();
  const ref = p.services.doc(serviceId);
  await ctx.db.runTransaction(async (tx) => {
    if (cmd.serviceId && !(await tx.get(ref)).exists) throw new HttpsError("not-found", "Service not found");
    const record: ServiceRecord<Timestamp> = { ...cmd.service, updatedAt: Timestamp.fromMillis(ctx.now()) };
    tx.set(ref, record);
    audit(ctx, p, tx, cmd.serviceId ? "service.update" : "service.create", { type: "service", id: serviceId });
  });
  return { serviceId };
}

export async function upsertStaff(ctx: Ctx, cmd: Cmd<"staff.upsert">) {
  const p = paths(ctx.db, cmd.businessId);
  const staffId = cmd.staffId ?? ctx.newId();
  const ref = p.staff.doc(staffId);
  const serviceIds = [...new Set(cmd.staff.serviceIds)];
  await ctx.db.runTransaction(async (tx) => {
    if (cmd.staffId && !(await tx.get(ref)).exists) throw new HttpsError("not-found", "Staff member not found");
    if (serviceIds.length > 0) {
      const services = await tx.getAll(...serviceIds.map((id) => p.services.doc(id)));
      if (services.some((s) => !s.exists)) throw new HttpsError("invalid-argument", "Unknown service in serviceIds");
    }
    const record: StaffRecord<Timestamp> = { ...cmd.staff, serviceIds, updatedAt: Timestamp.fromMillis(ctx.now()) };
    tx.set(ref, record);
    audit(ctx, p, tx, cmd.staffId ? "staff.update" : "staff.create", { type: "staff", id: staffId });
  });
  return { staffId };
}

export async function upsertException(ctx: Ctx, cmd: Cmd<"exception.upsert">) {
  const p = paths(ctx.db, cmd.businessId);
  const exceptionId = cmd.exceptionId ?? ctx.newId();
  const ref = p.exceptions.doc(exceptionId);
  await ctx.db.runTransaction(async (tx) => {
    if (cmd.exceptionId && !(await tx.get(ref)).exists) throw new HttpsError("not-found", "Exception not found");
    const record: ExceptionRecord<Timestamp> = { ...cmd.exception, updatedAt: Timestamp.fromMillis(ctx.now()) };
    tx.set(ref, record);
    audit(ctx, p, tx, cmd.exceptionId ? "exception.update" : "exception.create", {
      type: "exception",
      id: exceptionId,
    });
  });
  return { exceptionId };
}

export async function deleteException(ctx: Ctx, cmd: Cmd<"exception.delete">) {
  const p = paths(ctx.db, cmd.businessId);
  const ref = p.exceptions.doc(cmd.exceptionId);
  await ctx.db.runTransaction(async (tx) => {
    if (!(await tx.get(ref)).exists) throw new HttpsError("not-found", "Exception not found");
    tx.delete(ref);
    audit(ctx, p, tx, "exception.delete", { type: "exception", id: cmd.exceptionId });
  });
  return { ok: true as const };
}
