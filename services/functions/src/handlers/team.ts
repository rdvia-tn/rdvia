import { randomBytes, timingSafeEqual } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import {
  INVITATION_TTL_DAYS,
  MAX_MEMBERSHIPS_PER_USER,
  type BusinessRecord,
  type Command,
  type CommandResults,
  type InvitationRecord,
  type MemberRecord,
} from "@rdvia/shared";
import { audit, notifyOperatorsIn } from "../audit.js";
import { iso } from "../convert.js";
import type { Ctx } from "../deps.js";
import { businessEntitlements } from "../domain/billing.js";
import { loadBusiness } from "../domain/schedule.js";
import { DomainError } from "../errors.js";
import { paths, sha256 } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;
type RoleClaims = Record<string, "owner" | "staff">;

const DAY = 86_400_000;

/** Owner invites a staff member: a one-time link with a random token; only its hash is stored. */
export async function createInvitation(
  ctx: Ctx,
  cmd: Cmd<"invitation.create">,
): Promise<CommandResults["invitation.create"]> {
  const p = paths(ctx.db, cmd.businessId);
  const now = ctx.now();
  // Team size is a plan limit (ADR-0015): members plus invitations still pending.
  const [business, members, pending] = await Promise.all([
    loadBusiness(p),
    p.members.count().get(),
    p.invitations.where("status", "==", "pending").where("expiresAt", ">", Timestamp.fromMillis(now)).count().get(),
  ]);
  const { limits } = businessEntitlements(business, now);
  if (members.data().count + pending.data().count >= limits.members) {
    throw new DomainError("plan_limit", `The plan includes ${String(limits.members)} team members`);
  }
  const token = randomBytes(32).toString("base64url");
  const ref = p.invitations.doc(ctx.newId());
  const expiresAt = now + INVITATION_TTL_DAYS * DAY;
  const invitation: InvitationRecord<Timestamp> = {
    role: "staff",
    email: cmd.email,
    tokenHash: sha256(token),
    status: "pending",
    createdBy: ctx.caller.uid,
    acceptedBy: null,
    expiresAt: Timestamp.fromMillis(expiresAt),
    createdAt: Timestamp.fromMillis(now),
    updatedAt: Timestamp.fromMillis(now),
  };
  const batch = ctx.db.batch();
  batch.create(ref, invitation);
  audit(ctx, p, batch, "invitation.create", { type: "invitation", id: ref.id });
  await batch.commit();
  return { invitationId: ref.id, token, expiresAt: iso(expiresAt) };
}

export async function revokeInvitation(ctx: Ctx, cmd: Cmd<"invitation.revoke">) {
  const p = paths(ctx.db, cmd.businessId);
  const ref = p.invitations.doc(cmd.invitationId);
  await ctx.db.runTransaction(async (tx) => {
    const inv = (await tx.get(ref)).data() as InvitationRecord<Timestamp> | undefined;
    if (!inv) throw new DomainError("not_found", "Invitation not found");
    if (inv.status !== "pending") throw new DomainError("invitation_invalid", "Invitation is no longer pending");
    tx.update(ref, { status: "revoked", updatedAt: Timestamp.fromMillis(ctx.now()) });
    audit(ctx, p, tx, "invitation.revoke", { type: "invitation", id: cmd.invitationId });
  });
  return { ok: true as const };
}

const sameHash = (a: string, b: string): boolean =>
  a.length === b.length && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

/**
 * The invited person accepts with the token from the link. Every failure (unknown, used, revoked, expired,
 * wrong token or email) gives the same error, so links cannot be probed.
 */
export async function acceptInvitation(
  ctx: Ctx,
  cmd: Cmd<"invitation.accept">,
): Promise<CommandResults["invitation.accept"]> {
  const { businessId, invitationId } = cmd.invitation;
  const p = paths(ctx.db, businessId);
  const user = await ctx.auth.getUser(ctx.caller.uid);
  const claims = (user.customClaims ?? {}) as { r?: RoleClaims };
  const roles = claims.r ?? {};
  const invalid = () => new DomainError("invitation_invalid", "Invitation is invalid or expired");

  const role = await ctx.db.runTransaction(async (tx) => {
    const [invSnap, memberSnap, businessSnap] = await Promise.all([
      tx.get(p.invitations.doc(invitationId)),
      tx.get(p.member(ctx.caller.uid)),
      tx.get(p.business),
    ]);
    const inv = invSnap.data() as InvitationRecord<Timestamp> | undefined;
    if (
      !inv ||
      !businessSnap.exists ||
      inv.status !== "pending" ||
      inv.expiresAt.toMillis() <= ctx.now() ||
      !sameHash(inv.tokenHash, sha256(cmd.token)) ||
      (inv.email !== null && inv.email !== ctx.caller.email?.toLowerCase())
    ) {
      throw invalid();
    }
    const now = Timestamp.fromMillis(ctx.now());
    tx.update(invSnap.ref, { status: "accepted", acceptedBy: ctx.caller.uid, updatedAt: now });
    if (memberSnap.exists) return (memberSnap.data() as MemberRecord<Timestamp>).role; // Already a member.
    if (Object.keys(roles).length >= MAX_MEMBERSHIPS_PER_USER) {
      throw new DomainError("membership_limit", "This account is a member of too many businesses");
    }
    const member: MemberRecord<Timestamp> = { role: inv.role, email: ctx.caller.email, createdAt: now };
    tx.create(p.member(ctx.caller.uid), member);
    audit(ctx, p, tx, "member.add", { type: "member", id: ctx.caller.uid });
    // An account that joins by invitation needs no approval (ADR-0019): super admins are told it arrived.
    notifyOperatorsIn(ctx, tx, {
      action: "member.add",
      actor: { type: "user", uid: ctx.caller.uid },
      target: { type: "account", id: ctx.caller.uid },
      business: { id: businessId, name: (businessSnap.data() as BusinessRecord<Timestamp>).name },
    });
    return inv.role;
  });

  await ctx.auth.setCustomUserClaims(ctx.caller.uid, { ...claims, r: { ...roles, [businessId]: role } });
  ctx.log.info("invitation accepted", { businessId, invitationId });
  return { businessId };
}

/** Owner removes a staff member: membership deleted, claims updated, sessions revoked. */
export async function removeMember(ctx: Ctx, cmd: Cmd<"member.remove">) {
  const p = paths(ctx.db, cmd.businessId);
  if (cmd.uid === ctx.caller.uid) throw new DomainError("cannot_remove_member", "You cannot remove yourself");
  await ctx.db.runTransaction(async (tx) => {
    const [memberSnap, businessSnap] = await Promise.all([tx.get(p.member(cmd.uid)), tx.get(p.business)]);
    const member = memberSnap.data() as MemberRecord<Timestamp> | undefined;
    if (!member) throw new DomainError("not_found", "Member not found");
    const business = businessSnap.data() as BusinessRecord<Timestamp> | undefined;
    if (member.role === "owner" || business?.ownerUid === cmd.uid) {
      throw new DomainError("cannot_remove_member", "The owner cannot be removed");
    }
    tx.delete(memberSnap.ref);
    audit(ctx, p, tx, "member.remove", { type: "member", id: cmd.uid });
  });

  try {
    const user = await ctx.auth.getUser(cmd.uid);
    const claims = (user.customClaims ?? {}) as { r?: RoleClaims };
    const roles = Object.fromEntries(Object.entries(claims.r ?? {}).filter(([id]) => id !== cmd.businessId));
    await ctx.auth.setCustomUserClaims(cmd.uid, { ...claims, r: roles });
    await ctx.auth.revokeRefreshTokens(cmd.uid);
  } catch (err) {
    if ((err as { code?: string }).code !== "auth/user-not-found") throw err;
  }
  ctx.log.info("member removed", { removedUid: cmd.uid });
  return { ok: true as const };
}
