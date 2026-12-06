const E164 = /^\+[1-9][0-9]{7,14}$/;

/** True if the value is a phone number in E.164 format (`+` then 8 to 15 digits). */
export function isE164(value: string): boolean {
  return E164.test(value);
}

/**
 * Normalise a phone number typed by a person to E.164. Accepts spaces, dots, dashes and parentheses,
 * a leading `00` instead of `+`, and 8-digit Tunisian national numbers (prefixed with +216).
 * Returns `null` when the result is not valid E.164.
 */
export function normalizePhone(input: string, defaultCountryCode = "216"): string | null {
  let s = input.trim().replace(/[\s.\-()]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (/^[0-9]{8}$/.test(s)) s = `+${defaultCountryCode}${s}`;
  return isE164(s) ? s : null;
}

/** Masks a phone number for logs: keeps the country prefix and the last 2 digits. */
export function maskPhone(e164: string): string {
  if (!isE164(e164)) return "***";
  return e164.slice(0, 4) + "*".repeat(Math.max(0, e164.length - 6)) + e164.slice(-2);
}
