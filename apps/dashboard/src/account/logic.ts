/** Firebase Auth codes for a password that does not match (the code depends on email enumeration protection). */
const WRONG_PASSWORD = new Set(["auth/wrong-password", "auth/invalid-credential", "auth/invalid-login-credentials"]);

export function isWrongPassword(err: unknown): boolean {
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  return typeof code === "string" && WRONG_PASSWORD.has(code);
}

/** False for an account created with Google and never given a password: it confirms with Google instead. */
export const hasPassword = (user: { providerData: readonly { providerId: string }[] }): boolean =>
  user.providerData.some((provider) => provider.providerId === "password");

/** A failure of the confirmation step itself (password or Google window), or null when the error is another one. */
export function confirmFailure(err: unknown): "wrongPassword" | "wrongGoogleAccount" | "popupBlocked" | null {
  if (isWrongPassword(err)) return "wrongPassword";
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  if (code === "auth/user-mismatch") return "wrongGoogleAccount";
  if (code === "auth/popup-blocked") return "popupBlocked";
  return null;
}

/** Same comparison as the server (business.delete): trimmed, case-insensitive. */
export const nameMatches = (typed: string, name: string): boolean =>
  typed.trim().toLowerCase() === name.trim().toLowerCase();
