import { BUSINESS_TYPES, type BusinessType } from "@rdvia/shared";
import { notifyOperators } from "./audit.js";
import type { Deps } from "./deps.js";
import type { Logger } from "./log.js";
import { sha256 } from "./paths.js";

const isBusinessType = (value: unknown): value is BusinessType =>
  typeof value === "string" && (BUSINESS_TYPES as readonly string[]).includes(value);

/**
 * Trigger: someone joined the waitlist on the landing page. Super admins are told what kind of business it is
 * (ADR-0024); the sign-up's id is the person's WhatsApp number, so neither it nor any other field is copied.
 * Firestore triggers deliver at least once: the notification's id comes from the trigger event, so a repeat writes
 * the same document.
 */
export async function onWaitlistSignup(
  deps: Pick<Deps, "db" | "now" | "newId">,
  event: { id: string },
  signup: { business_type?: unknown } | undefined,
  log: Logger,
): Promise<string | null> {
  if (!signup) return null;
  const id = sha256(`waitlist:${event.id}`);
  await notifyOperators(
    deps,
    {
      action: "waitlist.signup",
      actor: { type: "visitor" },
      target: { type: "waitlist", id },
      businessType: isBusinessType(signup.business_type) ? signup.business_type : null,
    },
    id,
  );
  log.info("waitlist signup notified", { notificationId: id });
  return id;
}
