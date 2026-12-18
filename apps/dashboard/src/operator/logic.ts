import type { OperatorBusinessView, OperatorUserView } from "@rdvia/shared";

/** Business names by id, to show next to each account's memberships. */
export function businessNames(businesses: readonly OperatorBusinessView[]): Map<string, string> {
  return new Map(businesses.map((b) => [b.businessId, b.name]));
}

/**
 * Whether an account matches what the operator typed: part of its name, its email, or the name of a business it
 * belongs to. Case does not matter; an empty search matches everyone.
 */
export function matchesUser(user: OperatorUserView, names: ReadonlyMap<string, string>, search: string): boolean {
  const wanted = search.trim().toLowerCase();
  if (!wanted) return true;
  const haystack = [user.name, user.email, ...user.memberships.map((m) => names.get(m.businessId))];
  return haystack.some((text) => text?.toLowerCase().includes(wanted));
}
