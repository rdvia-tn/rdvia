import type { UserRecord } from "firebase-admin/auth";
import { Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import {
  COLLECTIONS,
  coveredUntil,
  subscriptionStatus,
  SUPPORT_ACCESS_MINUTES,
  type Command,
  type CommandResults,
  type OperatorBusinessView,
  type OperatorUserView,
  type Role,
  type SupportAccessRecord,
} from "@rdvia/shared";
import { audit } from "../audit.js";
import { iso } from "../convert.js";
import type { Ctx } from "../deps.js";
import { toState } from "../domain/billing.js";
import type { BusinessDoc } from "../domain/schedule.js";
import { DomainError } from "../errors.js";
import { paths } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

/** Businesses one list returns, newest first: far more than the pilot has. */
export const MAX_LISTED_BUSINESSES = 200;
/** Accounts per page of the users list. */
export const USERS_PAGE_SIZE = 100;
/** `auth.getUsers` takes at most 100 identifiers a call. */
const LOOKUP_BATCH = 100;

/** Operators: every business, newest first, with its owner's email, team size and subscription (ADR-0022). */
export async function listBusinesses(ctx: Ctx): Promise<CommandResults["operator.listBusinesses"]> {
  const snap = await ctx.db
    .collection(COLLECTIONS.businesses)
    .orderBy("createdAt", "desc")
    .limit(MAX_LISTED_BUSINESSES + 1)
    .get();
  const docs = snap.docs.slice(0, MAX_LISTED_BUSINESSES).map((d) => ({ ref: d.ref, b: d.data() as BusinessDoc }));

  const ownerUids = [...new Set(docs.map(({ b }) => b.ownerUid))];
  const emails = new Map<string, string | null>();
  for (let i = 0; i < ownerUids.length; i += LOOKUP_BATCH) {
    const { users } = await ctx.auth.getUsers(ownerUids.slice(i, i + LOOKUP_BATCH).map((uid) => ({ uid })));
    for (const user of users) emails.set(user.uid, user.email ?? null);
  }
  const counts = await Promise.all(docs.map(({ ref }) => ref.collection(COLLECTIONS.members).count().get()));

  const now = ctx.now();
  return {
    businesses: docs.map(({ ref, b }, i): OperatorBusinessView => {
      const state = b.subscription ? toState(b.subscription) : null;
      return {
        businessId: ref.id,
        name: b.name,
        type: b.type,
        defaultLanguage: b.defaultLanguage,
        phone: b.phone,
        onboarded: b.onboarded,
        createdAt: iso(b.createdAt.toMillis()),
        owner: { uid: b.ownerUid, email: emails.get(b.ownerUid) ?? null },
        members: counts[i]?.data().count ?? 0,
        subscription:
          b.subscription && state
            ? {
                plan: b.subscription.plan,
                status: subscriptionStatus(state, now),
                coveredUntil: iso(coveredUntil(state)),
              }
            : null,
      };
    }),
    truncated: snap.size > MAX_LISTED_BUSINESSES,
  };
}

const isRole = (value: unknown): value is Role => value === "owner" || value === "staff";

/** Firebase Auth gives dates as text ("Tue, 15 Dec 2026 10:00:00 GMT"), or nothing for a user who never signed in. */
function isoOrNull(date: string | null | undefined): string | null {
  const ms = date ? Date.parse(date) : NaN;
  return Number.isNaN(ms) ? null : iso(ms);
}

function userView(user: UserRecord): OperatorUserView {
  const claims = (user.customClaims ?? {}) as { r?: unknown; pa?: unknown };
  const roles = typeof claims.r === "object" && claims.r !== null ? (claims.r as Record<string, unknown>) : {};
  return {
    uid: user.uid,
    email: user.email ?? null,
    name: user.displayName ?? null,
    providers: user.providerData.map((p) => p.providerId),
    createdAt: isoOrNull(user.metadata.creationTime),
    lastSignInAt: isoOrNull(user.metadata.lastSignInTime),
    disabled: user.disabled,
    operator: claims.pa === true,
    memberships: Object.entries(roles).flatMap(([businessId, role]) => (isRole(role) ? [{ businessId, role }] : [])),
  };
}

/**
 * Operators: one page of accounts from Firebase Auth, with the businesses each belongs to (ADR-0022). Memberships
 * come from the role claims, which mirror the `members` documents.
 */
export async function listUsers(
  ctx: Ctx,
  cmd: Cmd<"operator.listUsers">,
): Promise<CommandResults["operator.listUsers"]> {
  try {
    const page = await ctx.auth.listUsers(USERS_PAGE_SIZE, cmd.pageToken);
    return { users: page.users.map(userView), nextPageToken: page.pageToken ?? null };
  } catch (err) {
    // https://firebase.google.com/docs/auth/admin/errors (the Auth emulator accepts any token, so this is not tested).
    if ((err as { code?: string }).code === "auth/invalid-page-token") {
      throw new HttpsError("invalid-argument", "Invalid page token");
    }
    throw err;
  }
}

/**
 * An operator opens a business (ADR-0022): for SUPPORT_ACCESS_MINUTES the security rules let them read it and the
 * dispatcher lets them run its commands. Opening again starts the hour over. Each opening is in the business's audit
 * log, where its owner can read it.
 */
export async function openSupport(ctx: Ctx, cmd: Cmd<"support.open">): Promise<CommandResults["support.open"]> {
  const p = paths(ctx.db, cmd.businessId);
  const expiresAt = ctx.now() + SUPPORT_ACCESS_MINUTES * 60_000;
  await ctx.db.runTransaction(async (tx) => {
    if (!(await tx.get(p.business)).exists) throw new DomainError("not_found", "Business not found");
    const access: SupportAccessRecord<Timestamp> = {
      openedAt: Timestamp.fromMillis(ctx.now()),
      expireAt: Timestamp.fromMillis(expiresAt),
    };
    tx.set(p.supportAccess.doc(ctx.caller.uid), access);
    audit(ctx, p, tx, "support.open", { type: "business", id: cmd.businessId });
  });
  ctx.log.info("support access opened");
  return { ok: true, expiresAt: iso(expiresAt) };
}

/** The operator leaves the business: the access ends now. Leaving twice changes nothing. */
export async function closeSupport(ctx: Ctx, cmd: Cmd<"support.close">): Promise<CommandResults["support.close"]> {
  const p = paths(ctx.db, cmd.businessId);
  const ref = p.supportAccess.doc(ctx.caller.uid);
  const closed = await ctx.db.runTransaction(async (tx) => {
    if (!(await tx.get(ref)).exists) return false;
    tx.delete(ref);
    audit(ctx, p, tx, "support.close", { type: "business", id: cmd.businessId });
    return true;
  });
  if (closed) ctx.log.info("support access closed");
  return { ok: true };
}
