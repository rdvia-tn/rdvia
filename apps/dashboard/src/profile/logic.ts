/** Longest name the profile form takes: a full name with room to spare. */
export const MAX_NAME_LENGTH = 80;

/** The account fields the profile reads (a Firebase Auth user has them all). */
export interface ProfileUser {
  displayName: string | null;
  email: string | null;
  providerData: readonly { providerId: string }[];
  metadata: { creationTime?: string; lastSignInTime?: string };
}

/** A typed name as it is saved: trimmed, with single spaces. */
export const cleanName = (typed: string): string => typed.trim().replace(/\s+/gu, " ");

/** What to call the person signed in: their name when they gave one, else their email. */
export const shownName = (user: Pick<ProfileUser, "displayName" | "email">): string =>
  cleanName(user.displayName ?? "") || (user.email ?? "");

export type SignInMethod = "password" | "google";

/** How the account signs in, password first. Other providers are not offered by the app. */
export function signInMethods(user: Pick<ProfileUser, "providerData">): SignInMethod[] {
  const ids = new Set(user.providerData.map((provider) => provider.providerId));
  const methods: SignInMethod[] = [];
  if (ids.has("password")) methods.push("password");
  if (ids.has("google.com")) methods.push("google");
  return methods;
}

/** What is wrong with a new password, checked before asking Firebase; null when it can be sent. */
export function passwordProblem(
  current: string,
  next: string,
  repeated: string,
  minLength: number,
): "weak" | "mismatch" | "same" | null {
  if (next.length < minLength) return "weak";
  if (next !== repeated) return "mismatch";
  if (next === current) return "same";
  return null;
}

/** A date Firebase Auth gives as text ("Thu, 17 Dec 2026 10:00:00 GMT") as a long date, or null without one. */
export function formatAccountDate(value: string | undefined, locale: string): string | null {
  const ms = value ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(ms)) return null;
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" }).format(ms);
}

const codeOf = (err: unknown): string =>
  typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";

/** True when Firebase refused a new password as too weak. */
export const isWeakPassword = (err: unknown): boolean => codeOf(err) === "auth/weak-password";

/** Message for a Firebase Auth failure while saving the profile: what the person can act on, else the general one. */
export function authErrorKey(err: unknown): "errors.network" | "errors.rateLimited" | "errors.generic" {
  switch (codeOf(err)) {
    case "auth/network-request-failed":
      return "errors.network";
    case "auth/too-many-requests":
      return "errors.rateLimited";
    default:
      return "errors.generic";
  }
}
