import { Timestamp, type Transaction, type WriteBatch } from "firebase-admin/firestore";
import {
  AUDIT_RETENTION_DAYS,
  daysFrom,
  NOTIFICATION_RETENTION_DAYS,
  notificationAudience,
  type AppointmentRecord,
  type AuditLogRecord,
  type NotificationDetails,
  type NotificationRecord,
  type OperatorAuditRecord,
  type OperatorNotificationRecord,
} from "@rdvia/shared";
import type { Ctx, DomainCtx } from "./deps.js";
import { globalPaths, type TenantPaths } from "./paths.js";

/**
 * Append an audit entry in the same transaction or batch as the change it records. When the action is one the team
 * or the owner is told about (`BUSINESS_NOTIFICATIONS`, ADR-0024), the notification is written with it, under the
 * same id: no change is recorded without its notification, and none is notified twice.
 */
export function audit(
  ctx: DomainCtx,
  p: TenantPaths,
  writer: Transaction | WriteBatch,
  action: string,
  target: { type: string; id: string },
  details: NotificationDetails = {},
): void {
  const now = ctx.now();
  const at = Timestamp.fromMillis(now);
  const entry: AuditLogRecord<Timestamp> = {
    actor: ctx.actor,
    action,
    target,
    correlationId: ctx.correlationId,
    at,
    expireAt: Timestamp.fromMillis(daysFrom(now, AUDIT_RETENTION_DAYS)),
  };
  const id = ctx.newId();
  writer.create(p.auditLog.doc(id), entry);

  const audience = notificationAudience(action);
  if (!audience) return;
  const notification: NotificationRecord<Timestamp> = {
    action: action as NotificationRecord<Timestamp>["action"],
    actor: ctx.actor,
    target,
    audience,
    details: withoutUndefined(details),
    at,
    expireAt: Timestamp.fromMillis(daysFrom(now, NOTIFICATION_RETENTION_DAYS)),
  };
  writer.create(p.notifications.doc(id), notification);
}

/** What a notification about an appointment says (ADR-0024): ids and the start, never the client's name. */
export function appointmentDetails(
  a: Pick<AppointmentRecord<Timestamp>, "serviceId" | "staffId" | "startAt" | "clientId">,
): NotificationDetails {
  return { serviceId: a.serviceId, staffId: a.staffId, startAt: a.startAt.toMillis(), clientId: a.clientId };
}

/** Firestore refuses `undefined` values: optional details are left out instead. */
function withoutUndefined(details: NotificationDetails): NotificationDetails {
  return Object.fromEntries(Object.entries(details).filter(([, v]) => v !== undefined));
}

export type OperatorNotice = Pick<OperatorNotificationRecord<Timestamp>, "action" | "actor" | "target"> &
  Partial<Pick<OperatorNotificationRecord<Timestamp>, "business" | "businessType">>;

type NotifyCtx = Pick<DomainCtx, "db" | "now" | "newId">;

function operatorNotification(ctx: NotifyCtx, notice: OperatorNotice): OperatorNotificationRecord<Timestamp> {
  const now = ctx.now();
  return {
    action: notice.action,
    actor: notice.actor,
    target: notice.target,
    business: notice.business ?? null,
    businessType: notice.businessType ?? null,
    at: Timestamp.fromMillis(now),
    expireAt: Timestamp.fromMillis(daysFrom(now, NOTIFICATION_RETENTION_DAYS)),
  };
}

/**
 * Tell Rdvia's super admins (ADR-0024) in the transaction or batch of the change: `operatorNotifications`, ids and
 * business names only.
 */
export function notifyOperatorsIn(ctx: NotifyCtx, writer: Transaction | WriteBatch, notice: OperatorNotice): void {
  writer.create(globalPaths(ctx.db).operatorNotifications.doc(ctx.newId()), operatorNotification(ctx, notice));
}

/**
 * Tell Rdvia's super admins on its own, after a change that is not one Firestore write (Auth changes, a deleted
 * business). `id`: a repeated call with the same id (a retried trigger) writes it once.
 */
export async function notifyOperators(ctx: NotifyCtx, notice: OperatorNotice, id?: string): Promise<void> {
  // `set`, not `create`: writing the same id again changes nothing that matters.
  await globalPaths(ctx.db)
    .operatorNotifications.doc(id ?? ctx.newId())
    .set(operatorNotification(ctx, notice));
}

/**
 * Record what a super admin did outside a business (ADR-0023): `operatorAudit`, ids only. Written on its own (not in a
 * transaction): the Auth changes it records cannot be part of a Firestore transaction anyway. The other super admins
 * are told about account changes (ADR-0024); a deleted business is told by `business.delete` itself, whoever deleted it.
 */
export async function operatorAudit(
  ctx: Ctx,
  action: OperatorAuditRecord<Timestamp>["action"],
  target: OperatorAuditRecord<Timestamp>["target"],
): Promise<void> {
  const entry: OperatorAuditRecord<Timestamp> = {
    actor: { type: "operator", uid: ctx.caller.uid },
    action,
    target,
    correlationId: ctx.correlationId,
    at: Timestamp.fromMillis(ctx.now()),
    expireAt: Timestamp.fromMillis(daysFrom(ctx.now(), AUDIT_RETENTION_DAYS)),
  };
  const id = ctx.newId();
  await globalPaths(ctx.db).operatorAudit.doc(id).create(entry);
  if (action !== "business.delete" && target.type === "account") {
    await notifyOperators(
      ctx,
      { action, actor: { type: "operator", uid: ctx.caller.uid }, target: { type: "account", id: target.id } },
      id,
    );
  }
}
