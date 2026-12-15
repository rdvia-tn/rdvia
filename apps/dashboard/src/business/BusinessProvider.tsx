import {
  COLLECTIONS,
  type BusinessRecord,
  type LocalizedText,
  type MemberRecord,
  type Role,
  type ServiceRecord,
  type StaffRecord,
} from "@rdvia/shared";
import { collection, doc, type Timestamp } from "firebase/firestore";
import { createContext, use, useEffect, useMemo, type ReactNode } from "react";
import { useAuth } from "../auth/AuthProvider";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveDoc, useLiveQuery, type Doc } from "../lib/live";

export type Business = Doc<BusinessRecord<Timestamp>>;
export type Service = Doc<ServiceRecord<Timestamp>>;
export type Staff = Doc<StaffRecord<Timestamp>>;

export interface BusinessContextValue {
  /** Null when the user has no business yet (onboarding starts by creating one). */
  businessId: string | null;
  role: Role | null;
  /** `undefined` while loading, `null` if missing. */
  business: Business | null | undefined;
  services: Service[] | undefined;
  staff: Staff[] | undefined;
  error: Error | null;
}

const BusinessContext = createContext<BusinessContextValue | null>(null);
const STORAGE_KEY = "rdvia.businessId";
const NO_ROLES: Readonly<Record<string, Role>> = {};

/** The business to show: the last one used if the user still has a role in it, else the first (sorted). */
export function pickBusiness(roles: Readonly<Record<string, Role>>, saved: string | null): string | null {
  if (saved && saved in roles) return saved;
  return Object.keys(roles).sort()[0] ?? null;
}

function savedBusiness(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function BusinessProvider({ children }: { children: ReactNode }) {
  const { state, refreshRoles } = useAuth();
  const { db } = firebaseServices();
  const uid = state.status === "signedIn" ? state.user.uid : null;
  const roles = useMemo(() => (state.status === "signedIn" ? state.roles : NO_ROLES), [state]);
  const businessId = pickBusiness(roles, savedBusiness());

  const refs = useMemo(() => {
    if (!businessId) return { business: null, member: null, services: null, staff: null };
    const base = doc(db, COLLECTIONS.businesses, businessId);
    return {
      business: base,
      member: uid ? doc(base, COLLECTIONS.members, uid) : null,
      services: collection(base, COLLECTIONS.services),
      staff: collection(base, COLLECTIONS.staff),
    };
  }, [db, businessId, uid]);

  const business = useLiveDoc<BusinessRecord<Timestamp>>(refs.business);
  const member = useLiveDoc<MemberRecord<Timestamp>>(refs.member);
  const services = useLiveQuery<ServiceRecord<Timestamp>>(refs.services);
  const staff = useLiveQuery<StaffRecord<Timestamp>>(refs.staff);

  // The role lives in the sign-in token (custom claim), which only refreshes by itself about every hour. When the
  // members document says something else (an ownership transfer happened), fetch a new token now: otherwise the new
  // owner keeps the staff menu until the next sign-in. The effect re-runs only when one of the two roles changes.
  const claimedRole = businessId ? (roles[businessId] ?? null) : null;
  const recordedRole = member.data?.role ?? null;
  useEffect(() => {
    if (roleNeedsRefresh(recordedRole, claimedRole)) void refreshRoles().catch(() => undefined);
  }, [recordedRole, claimedRole, refreshRoles]);

  const value = useMemo<BusinessContextValue>(
    () => ({
      businessId,
      role: businessId ? (roles[businessId] ?? null) : null,
      business: business.data,
      services: services.data?.toSorted(byName),
      staff: staff.data?.toSorted((a, b) => a.name.localeCompare(b.name)),
      error: business.error ?? services.error ?? staff.error,
    }),
    [businessId, roles, business, services, staff],
  );
  return <BusinessContext value={value}>{children}</BusinessContext>;
}

/** True when the members document and the token disagree about the user's role in the business. */
export function roleNeedsRefresh(recorded: Role | null, claimed: Role | null): boolean {
  return recorded !== null && claimed !== null && recorded !== claimed;
}

function byName(a: Service, b: Service): number {
  return localized(a.name, "fr").localeCompare(localized(b.name, "fr"));
}

/** Text in the wanted language, else the first language that has one. */
export function localized(text: LocalizedText, language: keyof LocalizedText): string {
  return text[language] ?? text.fr ?? text.en ?? text.ar ?? "";
}

export function rememberBusiness(businessId: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, businessId);
  } catch {
    // not persisted
  }
}

export function useBusiness(): BusinessContextValue {
  const ctx = use(BusinessContext);
  if (!ctx) throw new Error("useBusiness outside BusinessProvider");
  return ctx;
}

/** Business context once the business has loaded (pages behind the onboarding guard). */
export function useLoadedBusiness(): BusinessContextValue & {
  businessId: string;
  business: Business;
  services: Service[];
  staff: Staff[];
} {
  const ctx = useBusiness();
  const { businessId, business, services, staff } = ctx;
  if (!businessId || !business || !services || !staff) throw new Error("business not loaded");
  return { ...ctx, businessId, business, services, staff };
}
