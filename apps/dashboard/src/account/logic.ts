/** Firebase Auth codes for a password that does not match (the code depends on email enumeration protection). */
const WRONG_PASSWORD = new Set(["auth/wrong-password", "auth/invalid-credential", "auth/invalid-login-credentials"]);

export function isWrongPassword(err: unknown): boolean {
  const code = typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  return typeof code === "string" && WRONG_PASSWORD.has(code);
}

/** Same comparison as the server (business.delete): trimmed, case-insensitive. */
export const nameMatches = (typed: string, name: string): boolean =>
  typed.trim().toLowerCase() === name.trim().toLowerCase();
