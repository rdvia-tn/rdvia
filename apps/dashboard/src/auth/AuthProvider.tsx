import type { Role } from "@rdvia/shared";
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  onIdTokenChanged,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { services } from "../lib/firebase";

export type AuthState =
  | { status: "loading" }
  | { status: "signedOut" }
  | {
      status: "signedIn";
      user: User;
      roles: Readonly<Record<string, Role>>;
      /** Rdvia operator (`pa` claim, ADR-0015): may open the operator billing page. The server checks again. */
      platformAdmin: boolean;
    };

interface AuthContextValue {
  state: AuthState;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Force a token refresh so new custom claims (a business just created) reach Firestore rules. */
  refreshRoles: () => Promise<void>;
  /**
   * Sign in again with the password (destructive commands need a recent sign-in, ADR-0014), then refresh the ID
   * token so its `auth_time` is new. Rejects with Firebase's `auth/wrong-password` or `auth/invalid-credential`.
   */
  confirmPassword: (password: string) => Promise<void>;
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
          setState({
            status: "signedIn",
            user,
            roles: rolesFromClaims(token.claims),
            platformAdmin: token.claims.pa === true,
          });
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

  const confirmPassword = useCallback(
    async (password: string) => {
      const user = auth.currentUser;
      if (!user?.email) throw new Error("not signed in with a password");
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
      await user.getIdToken(true);
    },
    [auth],
  );

  const value = useMemo(
    () => ({ state, signIn, signUp, signOut, refreshRoles, confirmPassword }),
    [state, signIn, signUp, signOut, refreshRoles, confirmPassword],
  );
  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const ctx = use(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
