import { HttpsError } from "firebase-functions/https";
import { Timestamp } from "firebase-admin/firestore";
import {
  DEFAULT_BUSINESS_SETTINGS,
  DEFAULT_TIMEZONE,
  type BusinessRecord,
  type Command,
  type CommandResults,
  type MemberRecord,
  type WeeklyHours,
} from "@rdvia/shared";
import { audit, notifyOperatorsIn } from "../audit.js";
import { requireApprovedAccount } from "../authz.js";
import { initialSubscription } from "../domain/billing.js";
import type { Ctx } from "../deps.js";
import { paths } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

/** Businesses one account may own; keeps custom claims small (1000-byte limit) and limits abuse. */
export const MAX_BUSINESSES_PER_USER = 5;

/** Starting hours shown in onboarding: Mon–Fri 09:00–13:00 and 15:00–19:00, Sat 09:00–13:00. */
export const DEFAULT_OPENING_HOURS: WeeklyHours = {
  "1": [
    { start: "09:00", end: "13:00" },
    { start: "15:00", end: "19:00" },
  ],
  "2": [
    { start: "09:00", end: "13:00" },
    { start: "15:00", end: "19:00" },
  ],
  "3": [
    { start: "09:00", end: "13:00" },
    { start: "15:00", end: "19:00" },
  ],
  "4": [
    { start: "09:00", end: "13:00" },
    { start: "15:00", end: "19:00" },
  ],
  "5": [
    { start: "09:00", end: "13:00" },
    { start: "15:00", end: "19:00" },
  ],
  "6": [{ start: "09:00", end: "13:00" }],
};

type RoleClaims = Record<string, "owner" | "staff">;

export async function createBusiness(
  ctx: Ctx,
  cmd: Cmd<"business.create">,
): Promise<CommandResults["business.create"]> {
  const user = await ctx.auth.getUser(ctx.caller.uid);
  const claims = (user.customClaims ?? {}) as { r?: RoleClaims };
  const roles = claims.r ?? {};
  const owned = Object.values(roles).filter((r) => r === "owner").length;
  if (owned >= MAX_BUSINESSES_PER_USER) {
    throw new HttpsError(
      "resource-exhausted",
      `An account can own at most ${String(MAX_BUSINESSES_PER_USER)} businesses`,
    );
  }
  await requireApprovedAccount(ctx, owned > 0);

  const businessId = ctx.newId();
  const p = paths(ctx.db, businessId);
  const now = Timestamp.fromMillis(ctx.now());
  const business: BusinessRecord<Timestamp> = {
    name: cmd.profile.name,
    type: cmd.profile.type,
    defaultLanguage: cmd.profile.defaultLanguage,
    phone: cmd.profile.phone ?? null,
    timezone: DEFAULT_TIMEZONE,
    openingHours: DEFAULT_OPENING_HOURS,
    settings: DEFAULT_BUSINESS_SETTINGS,
    onboarded: false,
    ownerUid: ctx.caller.uid,
    subscription: initialSubscription(ctx.now()),
    createdAt: now,
    updatedAt: now,
  };
  const member: MemberRecord<Timestamp> = { role: "owner", email: ctx.caller.email, createdAt: now };

  const batch = ctx.db.batch();
  batch.create(p.business, business);
  batch.create(p.member(ctx.caller.uid), member);
  audit(ctx, p, batch, "business.create", { type: "business", id: businessId });
  notifyOperatorsIn(ctx, batch, {
    action: "business.create",
    actor: { type: "user", uid: ctx.caller.uid },
    target: { type: "business", id: businessId },
    business: { id: businessId, name: business.name },
  });
  await batch.commit();

  // Claims mirror membership for security rules. The client must refresh its ID token afterwards.
  await ctx.auth.setCustomUserClaims(ctx.caller.uid, { ...claims, r: { ...roles, [businessId]: "owner" } });
  ctx.log.info("business created", { businessId });
  return { businessId };
}

/** Partial update of the business document with an audit entry. */
async function updateBusiness(ctx: Ctx, businessId: string, action: string, fields: Record<string, unknown>) {
  const p = paths(ctx.db, businessId);
  await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(p.business);
    if (!snap.exists) throw new HttpsError("not-found", "Business not found");
    tx.update(p.business, { ...fields, updatedAt: Timestamp.fromMillis(ctx.now()) });
    audit(ctx, p, tx, action, { type: "business", id: businessId });
  });
  return { ok: true as const };
}

/**
 * The business's details: by its owner (`business.update`), or by a super admin from the businesses list
 * (`operator.updateBusiness`, ADR-0023). Both write `business.update` in its audit log, under the actor who did it.
 */
export const updateProfile = (ctx: Ctx, cmd: Cmd<"business.update"> | Cmd<"operator.updateBusiness">) =>
  updateBusiness(ctx, cmd.businessId, "business.update", {
    name: cmd.profile.name,
    type: cmd.profile.type,
    defaultLanguage: cmd.profile.defaultLanguage,
    phone: cmd.profile.phone ?? null,
  });

export const setSettings = (ctx: Ctx, cmd: Cmd<"business.setSettings">) =>
  updateBusiness(ctx, cmd.businessId, cmd.type, { settings: cmd.settings });

/** Replaces the whole weekly map: days left out become closed. */
export const setOpeningHours = (ctx: Ctx, cmd: Cmd<"business.setOpeningHours">) =>
  updateBusiness(ctx, cmd.businessId, cmd.type, { openingHours: cmd.openingHours });

export async function completeOnboarding(ctx: Ctx, cmd: Cmd<"business.completeOnboarding">) {
  const p = paths(ctx.db, cmd.businessId);
  const [services, staff] = await Promise.all([
    p.services.where("active", "==", true).limit(1).get(),
    p.staff.where("active", "==", true).limit(1).get(),
  ]);
  if (services.empty || staff.empty) {
    throw new HttpsError("failed-precondition", "Add at least one active service and one active staff member first");
  }
  return updateBusiness(ctx, cmd.businessId, cmd.type, { onboarded: true });
}
