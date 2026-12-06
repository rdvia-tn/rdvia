import { Timestamp } from "firebase-admin/firestore";

/** Replace Firestore Timestamps with ISO strings, recursively (for JSON responses such as data export). */
export function toJson(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(toJson);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJson(v)]));
  }
  return value;
}

export const iso = (ms: number): string => new Date(ms).toISOString();
