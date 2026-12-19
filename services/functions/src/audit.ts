import { Timestamp, type Transaction, type WriteBatch } from "firebase-admin/firestore";
import { AUDIT_RETENTION_DAYS, daysFrom, type AuditLogRecord, type OperatorAuditRecord } from "@rdvia/shared";
import type { Ctx, DomainCtx } from "./deps.js";
import { globalPaths, type TenantPaths } from "./paths.js";

/** Append an audit entry in the same transaction or batch as the change it records. */
export function audit(
  ctx: DomainCtx,
  p: TenantPaths,
  writer: Transaction | WriteBatch,
  action: string,
  target: { type: string; id: string },
): void {
  const entry: AuditLogRecord<Timestamp> = {
    actor: ctx.actor,
    action,
    target,
    correlationId: ctx.correlationId,
    at: Timestamp.fromMillis(ctx.now()),
    expireAt: Timestamp.fromMillis(daysFrom(ctx.now(), AUDIT_RETENTION_DAYS)),
  };
  writer.create(p.auditLog.doc(ctx.newId()), entry);
}

/**
 * Record what a super admin did outside a business (ADR-0023): `operatorAudit`, ids only. Written on its own (not in a
 * transaction): the Auth changes it records cannot be part of a Firestore transaction anyway.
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
  await globalPaths(ctx.db).operatorAudit.doc(ctx.newId()).create(entry);
}
