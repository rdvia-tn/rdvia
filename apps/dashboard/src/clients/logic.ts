/** Lower case and without accents, so "Hélène" is found by "helene". */
const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Digits only, so "+216 20 123 456" is found by "20123" or "216-20". */
const digits = (s: string): string => s.replace(/\D/g, "");

/** Client list filter: the term matches the name (ignoring case and accents) or part of the phone number. */
export function matchesSearch(client: { name: string; phone: string }, term: string): boolean {
  const q = term.trim();
  if (!q) return true;
  if (fold(client.name).includes(fold(q))) return true;
  const d = digits(q);
  return d.length > 0 && digits(client.phone).includes(d);
}

/**
 * Name of the downloaded export. Only the client id and the date: a file name is not a place for a name or a phone
 * number (it ends up in download lists and backups).
 */
export const exportFileName = (clientId: string, date: Date): string =>
  `rdvia-client-${clientId}-${date.toISOString().slice(0, 10)}.json`;

/** The export as pretty-printed JSON, ready to save. */
export const exportJson = (data: unknown): string => JSON.stringify(data, null, 2);

/** True when any of these appointments still occupies the calendar (confirmed, or waiting for its deposit). */
export const hasActiveAppointment = (appointments: readonly { status: string }[]): boolean =>
  appointments.some((a) => a.status === "confirmed" || a.status === "pending_deposit");
