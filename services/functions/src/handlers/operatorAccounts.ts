import type { UserRecord } from "firebase-admin/auth";
import { Timestamp } from "firebase-admin/firestore";
import type { Command, CommandResults, PlatformAdminRecord } from "@rdvia/shared";
import { operatorAudit } from "../audit.js";
import type { Ctx } from "../deps.js";
import { DomainError } from "../errors.js";
import { globalPaths } from "../paths.js";
import { removeAccount, requireRecentSignIn } from "./account.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

/**
 * The account a super admin acts on from the users list (ADR-0023): never their own (their Account page is for that)
 * and, unless `allowSuperAdmin`, never another super admin's: that role is taken away first, on purpose.
 */
async function targetAccount(ctx: Ctx, uid: string, allowSuperAdmin = false): Promise<UserRecord> {
  if (uid === ctx.caller.uid) throw new DomainError("own_account", "Not on your own account");
  const user = await ctx.auth.getUser(uid).catch((err: unknown) => {
    if ((err as { code?: string }).code === "auth/user-not-found") return null;
    throw err;
  });
  if (!user) throw new DomainError("not_found", "Account not found");
  if (!allowSuperAdmin) {
    const admin = await globalPaths(ctx.db).platformAdmins.doc(uid).get();
    if (admin.exists || user.customClaims?.pa === true) {
      throw new DomainError("super_admin_account", "Take the super admin role away first");
    }
  }
  return user;
}

/** The custom claims to keep (`r`: business roles) without the super admin claim. */
function withoutSuperAdmin(user: UserRecord): Record<string, unknown> {
  return Object.fromEntries(Object.entries(user.customClaims ?? {}).filter(([key]) => key !== "pa"));
}

/**
 * A super admin deletes an account (ADR-0023), as its owner could from their Account page: refused while it owns a
 * business. Needs a fresh sign-in, like every deletion.
 */
export async function deleteAccountAsOperator(
  ctx: Ctx,
  cmd: Cmd<"operator.deleteAccount">,
): Promise<CommandResults["operator.deleteAccount"]> {
  requireRecentSignIn(ctx);
  await targetAccount(ctx, cmd.uid);
  const ownsBusiness = () =>
    new DomainError("account_owns_business", "Delete the business or hand it to another owner first");
  const { left, devices } = await removeAccount(ctx, cmd.uid, "member.remove", ownsBusiness);
  await operatorAudit(ctx, "account.delete", { type: "account", id: cmd.uid });
  ctx.log.info("account deleted", { account: cmd.uid, businessesLeft: left, devices });
  return { ok: true, businessesLeft: left };
}

/**
 * A super admin blocks or unblocks an account (ADR-0023). Blocked, it cannot sign in or renew its session; its refresh
 * tokens are revoked, so the session it has ends when its ID token expires (within the hour). Needs a fresh sign-in:
 * a stolen session must not lock the other super admins out.
 */
export async function setAccountDisabled(
  ctx: Ctx,
  cmd: Cmd<"operator.setAccountDisabled">,
): Promise<CommandResults["operator.setAccountDisabled"]> {
  requireRecentSignIn(ctx);
  // Unblocking a super admin is harmless; blocking one is refused like the other actions.
  const user = await targetAccount(ctx, cmd.uid, !cmd.disabled);
  if (user.disabled !== cmd.disabled) {
    await ctx.auth.updateUser(cmd.uid, { disabled: cmd.disabled });
    if (cmd.disabled) await ctx.auth.revokeRefreshTokens(cmd.uid);
    await operatorAudit(ctx, cmd.disabled ? "account.disable" : "account.enable", { type: "account", id: cmd.uid });
    ctx.log.info(cmd.disabled ? "account blocked" : "account unblocked", { account: cmd.uid });
  }
  return { ok: true, disabled: cmd.disabled };
}

/**
 * A super admin gives or takes away the super admin role (ADR-0023), like `infra/scripts/platform-admin.mjs`: the
 * `platformAdmins/{uid}` document (what the `api` function and the rules check) and the `pa` claim (what the
 * dashboard shows). Taking it away also revokes the account's refresh tokens and ends its support access at once.
 * Needs a fresh sign-in: a stolen session must not give itself a lasting super admin.
 */
export async function setPlatformAdmin(
  ctx: Ctx,
  cmd: Cmd<"operator.setPlatformAdmin">,
): Promise<CommandResults["operator.setPlatformAdmin"]> {
  requireRecentSignIn(ctx);
  const user = await targetAccount(ctx, cmd.uid, true);
  const ref = globalPaths(ctx.db).platformAdmins.doc(cmd.uid);
  const isAdmin = (await ref.get()).exists;
  if (cmd.admin && !isAdmin) {
    const record: PlatformAdminRecord<Timestamp> = {
      email: user.email ?? null,
      createdAt: Timestamp.fromMillis(ctx.now()),
    };
    await ref.create(record);
  } else if (!cmd.admin && isAdmin) {
    await ref.delete();
  }
  // The claim follows the document even when the document was already right (a grant half done by hand).
  if (cmd.admin && user.customClaims?.pa !== true) {
    await ctx.auth.setCustomUserClaims(cmd.uid, { ...user.customClaims, pa: true });
  } else if (!cmd.admin && user.customClaims?.pa !== undefined) {
    await ctx.auth.setCustomUserClaims(cmd.uid, withoutSuperAdmin(user));
  }
  if (cmd.admin !== isAdmin) {
    if (!cmd.admin) await ctx.auth.revokeRefreshTokens(cmd.uid);
    await operatorAudit(ctx, cmd.admin ? "platformAdmin.grant" : "platformAdmin.revoke", {
      type: "account",
      id: cmd.uid,
    });
    ctx.log.info(cmd.admin ? "super admin granted" : "super admin revoked", { account: cmd.uid });
  }
  return { ok: true, admin: cmd.admin };
}

/**
 * A super admin sets a new password on an account (ADR-0023), for someone who lost theirs and cannot read their email.
 * An account made with Google gets a password too, as a second way to sign in. The password goes straight to Firebase
 * Auth: Rdvia never logs or stores it. The account's refresh tokens are revoked, so its other sessions end. Needs a
 * fresh sign-in, and is refused on another super admin, like blocking, and on an account without an email address.
 */
export async function setPasswordAsOperator(
  ctx: Ctx,
  cmd: Cmd<"operator.setPassword">,
): Promise<CommandResults["operator.setPassword"]> {
  requireRecentSignIn(ctx);
  const user = await targetAccount(ctx, cmd.uid);
  // Rdvia signs in with email and password or Google: a password without an email could never be used.
  if (!user.email) throw new DomainError("account_without_email", "This account has no email address");
  await ctx.auth.updateUser(cmd.uid, { password: cmd.password });
  await ctx.auth.revokeRefreshTokens(cmd.uid);
  await operatorAudit(ctx, "account.setPassword", { type: "account", id: cmd.uid });
  ctx.log.info("account password set", { account: cmd.uid });
  return { ok: true };
}

/**
 * A super admin sends an account a password reset link (ADR-0023). The server checks the limits and records it; the
 * dashboard then has Firebase Auth email its reset link to the address returned here (`sendPasswordResetEmail`), so
 * the person chooses the new password themselves. Needs a fresh sign-in, and is refused on another super admin.
 */
export async function sendPasswordResetAsOperator(
  ctx: Ctx,
  cmd: Cmd<"operator.sendPasswordReset">,
): Promise<CommandResults["operator.sendPasswordReset"]> {
  requireRecentSignIn(ctx);
  const user = await targetAccount(ctx, cmd.uid);
  if (!user.email) throw new DomainError("account_without_email", "This account has no email address");
  await operatorAudit(ctx, "account.sendPasswordReset", { type: "account", id: cmd.uid });
  ctx.log.info("account password reset sent", { account: cmd.uid });
  return { ok: true, email: user.email };
}
