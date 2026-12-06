import type { Role } from "@rdvia/shared";
import {
  createUserWithEmailAndPassword,
  onIdTokenChanged,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { services } from "../lib/firebase";

export type AuthState =
  | { status: "loading" }
  | { status: "signedOut" }
  | { status: "signedIn"; user: User; roles: Readonly<Record<string, Role>> };

interface AuthContextValue {
  state: AuthState;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Force a token refresh so new custom claims (a business just created) reach Firestore rules. */
  refreshRoles: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Roles from the `r` custom claim: businessId → role. A cache of the members docs, set by the functions. */
export function rolesFromClaims(claims: Record<string, unknown>): Record<string, Role> {
  const raw = claims.r;
  if (typeof raw !== "object" || raw === null) return {};
  const roles: Record<string, Role> = {};
  for (const [businessId, role] of Object.entries(raw as Record<string, unknown>)) {
    if (role === "owner" || role === "staff") roles[businessId] = role;
  }
  return roles;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { auth } = services();
  const [state, setState] = useState<AuthState>({ status: "loading" });

  useEffect(
    () =>
      onIdTokenChanged(auth, (user) => {
        if (!user) {
          setState({ status: "signedOut" });
          return;
        }
        void user.getIdTokenResult().then((token) => {
          setState({ status: "signedIn", user, roles: rolesFromClaims(token.claims) });
        });
      }),
    [auth],
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      await signInWithEmailAndPassword(auth, email, password);
    },
    [auth],
  );
  const signUp = useCallback(
    async (email: string, password: string) => {
      await createUserWithEmailAndPassword(auth, email, password);
    },
    [auth],
  );
  const signOut = useCallback(() => firebaseSignOut(auth), [auth]);
  const refreshRoles = useCallback(async () => {
    await auth.currentUser?.getIdToken(true); // fires onIdTokenChanged with the new claims
  }, [auth]);

  const value = useMemo(
    () => ({ state, signIn, signUp, signOut, refreshRoles }),
    [state, signIn, signUp, signOut, refreshRoles],
  );
  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const ctx = use(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
