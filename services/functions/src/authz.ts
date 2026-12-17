import { HttpsError } from "firebase-functions/https";
import { OWNER_ONLY_COMMANDS, type CommandType, type MemberRecord, type Role } from "@rdvia/shared";
import type { Timestamp } from "firebase-admin/firestore";
import type { Ctx } from "./deps.js";
import { globalPaths, paths } from "./paths.js";

/** Whether a role may run a command. Pure, unit-tested. */
export function canRun(role: Role | null, command: CommandType): boolean {
  if (role === null) return false;
  if (role === "owner") return true;
  return !OWNER_ONLY_COMMANDS.has(command);
}

/**
 * Check the caller's role for a business from the `members` document (source of truth; custom claims
 * are a cache used by security rules and may lag up to one token lifetime after a change).
 */
export async function requireRole(ctx: Ctx, businessId: string, command: CommandType): Promise<Role> {
  const snap = await paths(ctx.db, businessId).member(ctx.caller.uid).get();
  const role = snap.exists ? (snap.data() as MemberRecord<Timestamp>).role : null;
  if (!canRun(role, command) || role === null) {
    // Same error whether the business exists or not: no tenant enumeration.
    throw new HttpsError("permission-denied", "Not allowed for this business");
  }
  return role;
}

/**
 * Check that the caller is a Rdvia operator (`platformAdmins/{uid}`, ADR-0015). Operators run billing commands on
 * businesses they are not members of; nothing else is opened to them.
 */
export async function requirePlatformAdmin(ctx: Ctx): Promise<void> {
  const snap = await globalPaths(ctx.db).platformAdmins.doc(ctx.caller.uid).get();
  if (!snap.exists) throw new HttpsError("permission-denied", "Not allowed for this business");
}
