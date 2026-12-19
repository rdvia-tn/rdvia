import { HttpsError } from "firebase-functions/https";
import {
  OWNER_ONLY_COMMANDS,
  SUPPORT_BLOCKED_COMMANDS,
  type AccountRequestRecord,
  type CommandType,
  type MemberRecord,
  type Role,
  type SupportAccessRecord,
} from "@rdvia/shared";
import type { Timestamp } from "firebase-admin/firestore";
import type { Ctx } from "./deps.js";
import { DomainError } from "./errors.js";
import { globalPaths, paths } from "./paths.js";

/** Whether a role may run a command. Pure, unit-tested. */
export function canRun(role: Role | null, command: CommandType): boolean {
  if (role === null) return false;
  if (role === "owner") return true;
  return !OWNER_ONLY_COMMANDS.has(command);
}

/** Whether a Rdvia operator with support access to the business may run a command there. Pure, unit-tested. */
export function canRunWithSupport(command: CommandType): boolean {
  return !SUPPORT_BLOCKED_COMMANDS.has(command);
}

/**
 * Whether the caller is a Rdvia operator who opened this business and whose access has not ended (ADR-0022). Both
 * documents are read each time: revoking the operator role, or the end of the hour, stops the access at once.
 */
export async function hasSupportAccess(ctx: Ctx, businessId: string): Promise<boolean> {
  const [admin, access] = await Promise.all([
    globalPaths(ctx.db).platformAdmins.doc(ctx.caller.uid).get(),
    paths(ctx.db, businessId).supportAccess.doc(ctx.caller.uid).get(),
  ]);
  if (!admin.exists || !access.exists) return false;
  return (access.data() as SupportAccessRecord<Timestamp>).expireAt.toMillis() > ctx.now();
}

/**
 * Check that the caller may run a command in a business, and say as whom. A member is checked on their role from the
 * `members` document (source of truth; custom claims are a cache used by security rules and may lag up to one token
 * lifetime after a change). Anyone else, and a member whose role does not allow the command, passes only as a Rdvia
 * operator with support access to this business (ADR-0022).
 */
export async function requireAccess(
  ctx: Ctx,
  businessId: string,
  command: CommandType,
): Promise<"member" | "operator"> {
  const snap = await paths(ctx.db, businessId).member(ctx.caller.uid).get();
  const role = snap.exists ? (snap.data() as MemberRecord<Timestamp>).role : null;
  if (canRun(role, command)) return "member";
  if (canRunWithSupport(command) && (await hasSupportAccess(ctx, businessId))) return "operator";
  // Same error whether the business exists or not: no tenant enumeration.
  throw new HttpsError("permission-denied", "Not allowed for this business");
}

/**
 * Check that the caller is a Rdvia operator (`platformAdmins/{uid}`, ADR-0015). Operators run the operator commands
 * (billing, account approval, the lists, opening a business) on businesses they are not members of.
 */
export async function requirePlatformAdmin(ctx: Ctx): Promise<void> {
  const snap = await globalPaths(ctx.db).platformAdmins.doc(ctx.caller.uid).get();
  if (!snap.exists) throw new HttpsError("permission-denied", "Not allowed for this business");
}

/**
 * A new account creates a business only once a Rdvia operator has approved it (ADR-0019). Accounts that already own a
 * business, and operators, count as approved.
 */
export async function requireApprovedAccount(ctx: Ctx, ownsABusiness: boolean): Promise<void> {
  if (ownsABusiness) return;
  const g = globalPaths(ctx.db);
  const [request, admin] = await Promise.all([
    g.accountRequests.doc(ctx.caller.uid).get(),
    g.platformAdmins.doc(ctx.caller.uid).get(),
  ]);
  if (admin.exists) return;
  if (request.exists && (request.data() as AccountRequestRecord<Timestamp>).status === "approved") return;
  throw new DomainError("account_not_approved", "A Rdvia operator must approve this account first");
}
