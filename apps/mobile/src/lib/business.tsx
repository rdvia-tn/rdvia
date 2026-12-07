import AsyncStorage from "@react-native-async-storage/async-storage";
import { COLLECTIONS, type BusinessRecord, type Role, type ServiceRecord, type StaffRecord } from "@rdvia/shared";
import { collection, doc, type Timestamp } from "firebase/firestore";
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "./auth";
import { services as firebaseServices } from "./firebase";
import { useLiveDoc, useLiveQuery, type Doc } from "./live";
import { pickBusiness } from "./logic";

export type Business = Doc<BusinessRecord<Timestamp>>;
export type Service = Doc<ServiceRecord<Timestamp>>;
export type Staff = Doc<StaffRecord<Timestamp>>;

export interface BusinessContextValue {
  /** Null when the member belongs to no business. */
  businessId: string | null;
  role: Role | null;
  /** Business ids the member can switch between, sorted. */
  businessIds: string[];
  /** `undefined` while loading, `null` if missing. */
  business: Business | null | undefined;
  services: Service[] | undefined;
  staff: Staff[] | undefined;
  error: Error | null;
  selectBusiness: (businessId: string) => void;
}

const BusinessContext = createContext<BusinessContextValue | null>(null);
const STORAGE_KEY = "rdvia.businessId";
const NO_ROLES: Readonly<Record<string, Role>> = {};

export function BusinessProvider({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const { db } = firebaseServices();
  const roles = useMemo(() => (state.status === "signedIn" ? state.roles : NO_ROLES), [state]);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    void AsyncStorage.getItem(STORAGE_KEY)
      .then(setSaved)
      .catch(() => undefined);
  }, []);

  const selectBusiness = useCallback((businessId: string) => {
    setSaved(businessId);
    void AsyncStorage.setItem(STORAGE_KEY, businessId).catch(() => undefined);
  }, []);

  const businessId = pickBusiness(roles, saved);
  const refs = useMemo(() => {
    if (!businessId) return { business: null, services: null, staff: null };
    const base = doc(db, COLLECTIONS.businesses, businessId);
    return {
      business: base,
      services: collection(base, COLLECTIONS.services),
      staff: collection(base, COLLECTIONS.staff),
    };
  }, [db, businessId]);

  const business = useLiveDoc<BusinessRecord<Timestamp>>(refs.business);
  const services = useLiveQuery<ServiceRecord<Timestamp>>(refs.services);
  const staff = useLiveQuery<StaffRecord<Timestamp>>(refs.staff);

  const value = useMemo<BusinessContextValue>(
    () => ({
      businessId,
      role: businessId ? (roles[businessId] ?? null) : null,
      businessIds: Object.keys(roles).sort(),
      business: business.data,
      services: services.data,
      staff: staff.data,
      error: business.error ?? services.error ?? staff.error,
      selectBusiness,
    }),
    [businessId, roles, business, services, staff, selectBusiness],
  );
  return <BusinessContext value={value}>{children}</BusinessContext>;
}

export function useBusiness(): BusinessContextValue {
  const ctx = use(BusinessContext);
  if (!ctx) throw new Error("useBusiness outside BusinessProvider");
  return ctx;
}

export type LoadedBusiness = BusinessContextValue & {
  businessId: string;
  business: Business;
  services: Service[];
  staff: Staff[];
};

/** Business context once loaded, or null while it (re)loads, e.g. right after switching business. */
export function useLoadedBusiness(): LoadedBusiness | null {
  const ctx = useBusiness();
  const { businessId, business, services, staff } = ctx;
  if (!businessId || !business || !services || !staff) return null;
  return { ...ctx, businessId, business, services, staff };
}
