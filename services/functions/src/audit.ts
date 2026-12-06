import { Timestamp, type Transaction, type WriteBatch } from "firebase-admin/firestore";
import type { AuditLogRecord } from "@rdvia/shared";
import type { Ctx } from "./deps.js";
import type { TenantPaths } from "./paths.js";

/** Append an audit entry in the same transaction or batch as the change it records. */
export function audit(
  ctx: Ctx,
  p: TenantPaths,
  writer: Transaction | WriteBatch,
  action: string,
  target: { type: string; id: string },
): void {
  const entry: AuditLogRecord<Timestamp> = {
    actor: { type: "member", uid: ctx.caller.uid },
    action,
    target,
    correlationId: ctx.correlationId,
    at: Timestamp.fromMillis(ctx.now()),
  };
  writer.create(p.auditLog.doc(ctx.newId()), entry);
}
