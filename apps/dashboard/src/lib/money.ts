import { MILLIMES_PER_DINAR } from "@rdvia/shared";

/**
 * Parse an amount typed in dinars ("25", "12.5", "12,500", "1 250,000") into integer millimes.
 * Returns null for anything that is not a non-negative amount with at most 3 decimals.
 */
export function parseDinars(input: string): number | null {
  const s = input
    .trim()
    .replace(/[\s  ]/g, "")
    .replace(",", ".");
  if (!/^\d+(\.\d{0,3})?$/.test(s)) return null;
  const [whole = "0", frac = ""] = s.split(".");
  return Number(whole) * MILLIMES_PER_DINAR + Number(frac.padEnd(3, "0"));
}

/** Millimes as an editable dinar string: 12500 → "12.5", 25000 → "25". */
export function millimesToInput(millimes: number): string {
  const whole = Math.floor(millimes / MILLIMES_PER_DINAR);
  const frac = String(millimes % MILLIMES_PER_DINAR)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return frac ? `${String(whole)}.${frac}` : String(whole);
}

/** Millimes formatted as Tunisian dinars for a locale (3 decimals, as TND is quoted). */
export function formatMillimes(millimes: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "TND", minimumFractionDigits: 3 }).format(
    millimes / MILLIMES_PER_DINAR,
  );
}
