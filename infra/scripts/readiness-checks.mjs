// Pilot readiness of one business (ADR-0014): pure checks on what pilot-readiness.mjs reads from Firestore, Auth
// and the functions' parameters. A `fail` blocks going live; a `warn` needs a look.
import { check } from "./whatsapp-lib.mjs";

/**
 * @param {{
 *   businessId: string,
 *   business: Record<string, any> | null,
 *   route: Record<string, any> | null,
 *   ownerClaims: Record<string, any> | null,
 *   services: Record<string, any>[],
 *   staff: Record<string, any>[],
 *   params: Record<string, string>,
 *   templateNames: string[],
 * }} input
 */
export function businessChecks({ businessId, business, route, ownerClaims, services, staff, params, templateNames }) {
  if (!business) return [check("business exists", false, `businesses/${businessId} not found`)];
  const activeServices = services.filter((s) => s.active);
  const activeIds = new Set(activeServices.map((s) => s.id));
  const bookable = staff.filter((m) => m.active && (m.serviceIds ?? []).some((id) => activeIds.has(id)));
  const openDays = Object.values(business.openingHours ?? {}).filter((d) => Array.isArray(d) && d.length > 0).length;
  const phoneNumberId = business.whatsapp?.phoneNumberId ?? null;
  // Absent: the defaults apply (reminders on); empty: the owner turned reminders off.
  const reminderOffsets = business.settings?.reminderOffsetsMin;
  return [
    check("onboarding finished", business.onboarded === true, `onboarded ${String(business.onboarded)}`),
    check("timezone is Africa/Tunis", business.timezone === "Africa/Tunis", `timezone ${business.timezone ?? "?"}`, "warn"),
    check("at least one active service", activeServices.length > 0, `${activeServices.length} active`),
    check("someone can be booked", bookable.length > 0, `${bookable.length} staff with an active service`),
    check("open at least one day a week", openDays > 0, `${openDays} open days`),
    check(
      "owner's sign-in has the owner role",
      ownerClaims?.r?.[businessId] === "owner",
      ownerClaims ? `role ${ownerClaims.r?.[businessId] ?? "none"}` : "owner account not found",
    ),
    check("WhatsApp number linked", Boolean(phoneNumberId), phoneNumberId ? `phone number id ${phoneNumberId}` : "not linked"),
    check(
      "number routes to this business",
      Boolean(phoneNumberId) && route?.businessId === businessId,
      route ? `whatsappNumbers → ${route.businessId}` : "no routing document",
    ),
    check(
      "reminders on",
      reminderOffsets === undefined || reminderOffsets.length > 0,
      reminderOffsets === undefined ? "default offsets" : `offsets ${JSON.stringify(reminderOffsets)}`,
      "warn",
    ),
    check(
      "reminder template defined",
      templateNames.includes(reminderTemplate(params)),
      `REMINDER_TEMPLATE ${reminderTemplate(params)}${templateNames.includes(reminderTemplate(params)) ? "" : " is not in infra/whatsapp/templates.json"}`,
    ),
  ];
}

/** Template the reminder task sends: REMINDER_TEMPLATE, or its default in services/functions/src/index.ts. */
export function reminderTemplate(params) {
  return params.REMINDER_TEMPLATE || "appointment_reminder";
}

/** Parse a dotenv file (KEY=value lines; the functions' committed, secret-free parameters). */
export function parseDotenv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trimStart().startsWith("#")) out[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return out;
}
