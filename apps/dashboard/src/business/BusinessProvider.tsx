import {
  COLLECTIONS,
  type BusinessRecord,
  type LocalizedText,
  type Role,
  type ServiceRecord,
  type StaffRecord,
} from "@rdvia/shared";
import { collection, doc, type Timestamp } from "firebase/firestore";
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveDoc, useLiveQuery, type Doc } from "../lib/live";

export type Business = Doc<BusinessRecord<Timestamp>>;
export type Service = Doc<ServiceRecord<Timestamp>>;
export type Staff = Doc<StaffRecord<Timestamp>>;

/** A business a Rdvia operator opened with support access (ADR-0022), until `expiresAt` (epoch ms). */
export interface SupportSession {
  /** The operator who opened it: a session left in the browser is not picked up by another account. */
  uid: string;
  businessId: string;
  /** Its name when it was opened: said when the access ends, even if the business can no longer be read then. */
  name: string;
  expiresAt: number;
}

/** Why the dashboard left a business opened with support access other than with "Leave". */
export interface SupportEnd {
  name: string;
  /**
   * `expired`: the hour is over. `lost`: the business could no longer be read before that (role or access revoked).
   * `deleted`: the super admin deleted it (ADR-0023).
   */
  reason: "expired" | "lost" | "deleted";
  expiresAt: number;
}

export interface BusinessContextValue {
  /** Null when the user has no business yet (onboarding starts by creating one). */
  businessId: string | null;
  /** "owner" while a Rdvia operator works in a business they opened: they see what its owner sees. */
  role: Role | null;
  /** Set while a Rdvia operator works in a business they opened, instead of their own. */
  support: SupportSession | null;
  /** After `support.open` succeeded: show that business until the access ends. Again with a new end: one more hour. */
  enterSupport: (businessId: string, name: string, expiresAt: number) => void;
  /** Back to the operator's own dashboard; with `ended`, the Super admin page then says why. */
  leaveSupport: (ended?: SupportEnd) => void;
  /** Set when the access ended other than with "Leave", for the Super admin page to say so; cleared by the next opening. */
  supportEnded: SupportEnd | null;
  dismissSupportEnded: () => void;
  /** `undefined` while loading, `null` if missing. */
  business: Business | null | undefined;
  services: Service[] | undefined;
  staff: Staff[] | undefined;
  error: Error | null;
}

const BusinessContext = createContext<BusinessContextValue | null>(null);
const STORAGE_KEY = "rdvia.businessId";
/** Kept for the tab only (sessionStorage): a reload stays in the opened business, a new tab starts at home. */
const SUPPORT_KEY = "rdvia.support";
const NO_ROLES: Readonly<Record<string, Role>> = {};
/** A read refused this close to the end is the end itself, not a lost access. */
const END_MARGIN_MS = 60_000;

/** The support session saved in the tab, if it is well formed and not over. */
export function parseSupport(raw: string | null, now: number): SupportSession | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<SupportSession> | null;
    if (
      typeof value?.uid !== "string" ||
      typeof value.businessId !== "string" ||
      typeof value.name !== "string" ||
      typeof value.expiresAt !== "number" ||
      value.expiresAt <= now
    ) {
      return null;
    }
    return { uid: value.uid, businessId: value.businessId, name: value.name, expiresAt: value.expiresAt };
  } catch {
    return null;
  }
}

function savedSupport(): SupportSession | null {
  try {
    return parseSupport(sessionStorage.getItem(SUPPORT_KEY), Date.now());
  } catch {
    return null;
  }
}

function saveSupport(session: SupportSession | null): void {
  try {
    if (session) sessionStorage.setItem(SUPPORT_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(SUPPORT_KEY);
  } catch {
    // not persisted: the session lasts until the page reloads
  }
}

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
  const { state } = useAuth();
  const { db } = firebaseServices();
  const navigate = useNavigate();
  const roles = useMemo(() => (state.status === "signedIn" ? state.roles : NO_ROLES), [state]);
  const [opened, setOpened] = useState(savedSupport);
  const [supportEnded, setSupportEnded] = useState<SupportEnd | null>(null);
  // Only for the operator who opened it; the server checks every read and every command again.
  const operatorUid = state.status === "signedIn" && state.platformAdmin ? state.user.uid : null;
  const support = opened?.uid === operatorUid ? opened : null;
  const businessId = support?.businessId ?? pickBusiness(roles, savedBusiness());

  const enterSupport = useCallback(
    (id: string, name: string, expiresAt: number) => {
      if (!operatorUid) return;
      const session = { uid: operatorUid, businessId: id, name, expiresAt };
      saveSupport(session);
      setOpened(session);
      setSupportEnded(null);
    },
    [operatorUid],
  );
  const leaveSupport = useCallback((ended?: SupportEnd) => {
    saveSupport(null);
    setOpened(null);
    // A business deleted with support access may have been noticed as lost first: the reason given here wins.
    if (ended) setSupportEnded(ended);
  }, []);
  const dismissSupportEnded = useCallback(() => {
    setSupportEnded(null);
  }, []);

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
  const error = business.error ?? services.error ?? staff.error;

  // The access ends on the server at `expiresAt`: go back to the Operator page then, and as soon as the business can
  // no longer be read (access or operator role revoked, business deleted). The Operator page says why (WCAG 2.2.1):
  // otherwise an operator with a business of their own would carry on in it without noticing the switch.
  const lost = Boolean(support) && (error !== null || business.data === null);
  useEffect(() => {
    if (!support) return;
    const { name, expiresAt } = support;
    const id = setTimeout(
      () => {
        const early = lost && Date.now() < expiresAt - END_MARGIN_MS;
        // A deletion told by leaveSupport just before this runs wins too: the business is gone, not hidden.
        setSupportEnded((ended) =>
          ended?.reason === "deleted" ? ended : { name, reason: early ? "lost" : "expired", expiresAt },
        );
        leaveSupport();
        void navigate("/operator");
      },
      lost ? 0 : Math.max(0, expiresAt - Date.now()),
    );
    return () => {
      clearTimeout(id);
    };
  }, [support, lost, leaveSupport, navigate]);

  const value = useMemo<BusinessContextValue>(
    () => ({
      businessId,
      role: support ? "owner" : businessId ? (roles[businessId] ?? null) : null,
      support,
      enterSupport,
      leaveSupport,
      supportEnded,
      dismissSupportEnded,
      // While the lost access is being left, keep loading instead of flashing an error.
      business: lost ? undefined : business.data,
      services: services.data?.toSorted(byName),
      staff: staff.data?.toSorted((a, b) => a.name.localeCompare(b.name)),
      error: lost ? null : error,
    }),
    [
      businessId,
      roles,
      support,
      enterSupport,
      leaveSupport,
      supportEnded,
      dismissSupportEnded,
      lost,
      business,
      services,
      staff,
      error,
    ],
  );
  return <BusinessContext value={value}>{children}</BusinessContext>;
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
