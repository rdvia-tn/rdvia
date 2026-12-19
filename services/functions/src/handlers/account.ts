import { Timestamp, type CollectionReference, type DocumentReference } from "firebase-admin/firestore";
import {
  COLLECTIONS,
  RECENT_SIGN_IN_MS,
  type BusinessRecord,
  type Command,
  type CommandResults,
  type MemberRecord,
  type Role,
} from "@rdvia/shared";
import { audit, notifyOperators, operatorAudit } from "../audit.js";
import type { Ctx } from "../deps.js";
import { DomainError } from "../errors.js";
import { globalPaths, paths } from "../paths.js";
import { MAX_BUSINESSES_PER_USER } from "./business.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;
type RoleClaims = Record<string, Role>;

const BATCH_SIZE = 400;

/** Destructive commands need a fresh sign-in (`auth_time` of the ID token), not only a valid session. */
export function requireRecentSignIn(ctx: Ctx): void {
  const at = ctx.caller.authTime;
  if (at === undefined || ctx.now() - at * 1000 > RECENT_SIGN_IN_MS) {
    throw new DomainError("recent_login_required", "Sign in again to confirm this action");
  }
}

/** Set (or with `role` null remove) one business in a user's role claims. Missing users are ignored. */
async function setRoleClaim(ctx: Ctx, uid: string, businessId: string, role: Role | null): Promise<void> {
  try {
    const user = await ctx.auth.getUser(uid);
    const claims = (user.customClaims ?? {}) as { r?: RoleClaims };
    const roles = Object.fromEntries(Object.entries(claims.r ?? {}).filter(([id]) => id !== businessId));
    await ctx.auth.setCustomUserClaims(uid, { ...claims, r: role ? { ...roles, [businessId]: role } : roles });
  } catch (err) {
    if ((err as { code?: string }).code !== "auth/user-not-found") throw err;
  }
}

async function deleteRefs(ctx: Ctx, refs: DocumentReference[]): Promise<void> {
  for (let i = 0; i < refs.length; i += BATCH_SIZE) {
    const batch = ctx.db.batch();
    for (const ref of refs.slice(i, i + BATCH_SIZE)) batch.delete(ref);
    await batch.commit();
  }
}

/** Delete every document of a top-level collection that points at the business. */
async function deleteWhereBusiness(ctx: Ctx, collection: CollectionReference, businessId: string): Promise<number> {
  let deleted = 0;
  for (;;) {
    const snap = await collection.where("businessId", "==", businessId).limit(BATCH_SIZE).get();
    if (snap.empty) return deleted;
    await deleteRefs(
      ctx,
      snap.docs.map((d) => d.ref),
    );
    deleted += snap.size;
  }
}

/**
 * The owner hands the business to a staff member. The new owner gets every owner right; the caller stays on as
 * staff (they can leave later with `account.delete`, or be removed by the new owner). A super admin with support
 * access (ADR-0023) hands it over the same way on the owner's behalf: the owner then stays on as staff.
 */
export async function transferOwnership(
  ctx: Ctx,
  cmd: Cmd<"business.transferOwnership">,
): Promise<CommandResults["business.transferOwnership"]> {
  requireRecentSignIn(ctx);
  const p = paths(ctx.db, cmd.businessId);
  const support = ctx.actor.type === "operator";
  if (cmd.uid === ctx.caller.uid) throw new DomainError("cannot_transfer", "Not to yourself");
  // On the owner's behalf, never to a super admin: support access must not turn into owning the business.
  if (support && (await globalPaths(ctx.db).platformAdmins.doc(cmd.uid).get()).exists) {
    throw new DomainError("cannot_transfer", "Not to a super admin");
  }

  // The new owner must not go over the ownership limit (same rule as business.create).
  const target = await ctx.auth.getUser(cmd.uid).catch(() => null);
  const targetRoles = ((target?.customClaims ?? {}) as { r?: RoleClaims }).r ?? {};
  const owned = Object.values(targetRoles).filter((r) => r === "owner").length;
  if (!target || owned >= MAX_BUSINESSES_PER_USER) {
    throw new DomainError("cannot_transfer", "This member cannot take over the business");
  }

  const previousOwner = await ctx.db.runTransaction(async (tx) => {
    const business = (await tx.get(p.business)).data() as BusinessRecord<Timestamp> | undefined;
    // Support hands the business over from its current owner; anyone else only from themselves.
    const fromUid = support ? business?.ownerUid : ctx.caller.uid;
    if (!business || !fromUid || business.ownerUid !== fromUid) {
      throw new DomainError("cannot_transfer", "Only the owner can transfer the business");
    }
    const [fromSnap, theirsSnap] = await Promise.all([tx.get(p.member(fromUid)), tx.get(p.member(cmd.uid))]);
    const theirs = theirsSnap.data() as MemberRecord<Timestamp> | undefined;
    if (!fromSnap.exists) throw new DomainError("cannot_transfer", "Only the owner can transfer the business");
    if (theirs?.role !== "staff") throw new DomainError("cannot_transfer", "Transfer to a member of the team");
    const now = Timestamp.fromMillis(ctx.now());
    tx.update(p.business, { ownerUid: cmd.uid, updatedAt: now });
    tx.update(theirsSnap.ref, { role: "owner" });
    tx.update(fromSnap.ref, { role: "staff" });
    audit(ctx, p, tx, "business.transferOwnership", { type: "member", id: cmd.uid });
    return fromUid;
  });

  // Claims mirror membership for security rules; both users refresh their ID token (the app does it on success).
  await setRoleClaim(ctx, cmd.uid, cmd.businessId, "owner");
  await setRoleClaim(ctx, previousOwner, cmd.businessId, "staff");
  ctx.log.info("business transferred", { newOwnerUid: cmd.uid });
  return { ok: true };
}

/**
 * The owner, or a super admin with support access (ADR-0023), closes the business. Deleted: every document under businesses/{businessId} (clients, conversations,
 * appointments, payments, calls, audit log, …), call recordings, and the server-only indexes that point at it
 * (WhatsApp number routing, payment refs, voice calls, webhook and push events). Members lose access. Backups keep
 * a copy until they expire (docs/privacy/processing-register.md).
 */
export async function deleteBusiness(
  ctx: Ctx,
  cmd: Cmd<"business.delete">,
): Promise<CommandResults["business.delete"]> {
  requireRecentSignIn(ctx);
  const p = paths(ctx.db, cmd.businessId);
  const g = globalPaths(ctx.db);
  const business = (await p.business.get()).data() as BusinessRecord<Timestamp> | undefined;
  if (!business) throw new DomainError("not_found", "Business not found");
  const support = ctx.actor.type === "operator";
  if (!support && business.ownerUid !== ctx.caller.uid) throw new DomainError("not_found", "Business not found");
  if (cmd.confirmName.trim().toLowerCase() !== business.name.trim().toLowerCase()) {
    throw new DomainError("confirmation_mismatch", "Type the business name to confirm");
  }

  // Stop routing first, so nothing new arrives for the business while it is being deleted.
  await deleteWhereBusiness(ctx, g.whatsappNumbers, cmd.businessId);

  const calls = await p.calls.where("recordingPath", "!=", null).get();
  if (!calls.empty) {
    const store = ctx.recordings();
    if (!store) throw new DomainError("recording_unavailable", "Recording storage is not configured");
    for (const call of calls.docs) await store.delete(call.get("recordingPath") as string);
  }

  const indexes = [g.paymentRefs, g.voiceCalls, g.webhookEvents, g.providerMessages, g.pushEvents];
  let indexed = 0;
  for (const c of indexes) indexed += await deleteWhereBusiness(ctx, c, cmd.businessId);

  const members = (await p.members.get()).docs.map((d) => d.id);
  await ctx.db.recursiveDelete(p.business);

  for (const uid of members) {
    await setRoleClaim(ctx, uid, cmd.businessId, null);
    // Others are signed out of the business at once; the caller refreshes their token instead.
    if (uid !== ctx.caller.uid) {
      await ctx.auth.revokeRefreshTokens(uid).catch((err: unknown) => {
        if ((err as { code?: string }).code !== "auth/user-not-found") throw err;
      });
    }
  }
  // The audit log went with the business: this line is the record of the deletion (ids and counts only), and
  // `operatorAudit` too when a super admin deleted it.
  if (support) await operatorAudit(ctx, "business.delete", { type: "business", id: cmd.businessId });
  await notifyOperators(ctx, {
    action: "business.delete",
    actor: support ? { type: "operator", uid: ctx.caller.uid } : { type: "user", uid: ctx.caller.uid },
    target: { type: "business", id: cmd.businessId },
    business: { id: cmd.businessId, name: business.name },
  });
  ctx.log.info("business deleted", { members: members.length, recordings: calls.size, indexes: indexed });
  return { ok: true, members: members.length };
}

/**
 * The caller deletes their account: see `removeAccount`. Refused while they own a business.
 */
export async function deleteAccount(ctx: Ctx): Promise<CommandResults["account.delete"]> {
  requireRecentSignIn(ctx);
  const ownsBusiness = () =>
    new DomainError("owner_of_business", "Transfer or delete your businesses before deleting your account");
  const { left, devices } = await removeAccount(ctx, ctx.caller.uid, "member.leave", ownsBusiness);
  ctx.log.info("account deleted", { businessesLeft: left, devices });
  return { ok: true, businessesLeft: left };
}

/**
 * Delete an account: membership in every business (with an audit entry there, `member.leave` when the person leaves,
 * `member.remove` when a super admin deletes the account), their email on the invitations they accepted, their push
 * devices and account request, then the Firebase Auth user. Refused, with `ownsBusiness()`, while the account owns a
 * business.
 */
export async function removeAccount(
  ctx: Ctx,
  uid: string,
  action: "member.leave" | "member.remove",
  ownsBusiness: () => DomainError,
): Promise<{ left: number; devices: number }> {
  const owned = await ctx.db.collection(COLLECTIONS.businesses).where("ownerUid", "==", uid).limit(1).get();
  if (!owned.empty) throw ownsBusiness();

  const user = await ctx.auth.getUser(uid);
  const roles = ((user.customClaims ?? {}) as { r?: RoleClaims }).r ?? {};
  let left = 0;
  for (const businessId of Object.keys(roles)) {
    const p = paths(ctx.db, businessId);
    const memberSnap = await p.member(uid).get();
    const accepted = await p.invitations.where("acceptedBy", "==", uid).get();
    const batch = ctx.db.batch();
    for (const inv of accepted.docs) batch.update(inv.ref, { email: null, updatedAt: Timestamp.fromMillis(ctx.now()) });
    if (memberSnap.exists) {
      if ((memberSnap.data() as MemberRecord<Timestamp>).role === "owner") throw ownsBusiness();
      batch.delete(memberSnap.ref);
      audit(ctx, p, batch, action, { type: "member", id: uid });
      left++;
    }
    await batch.commit();
  }

  const g = globalPaths(ctx.db);
  const devices = await g.pushDevices.where("uid", "==", uid).get();
  await deleteRefs(ctx, [...devices.docs.map((d) => d.ref), g.accountRequests.doc(uid)]);
  await ctx.auth.deleteUser(uid);
  return { left, devices: devices.size };
}
