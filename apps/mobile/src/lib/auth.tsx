import type { Role } from "@rdvia/shared";
import {
  EmailAuthProvider,
  onIdTokenChanged,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { services } from "./firebase";
import { run } from "./api";
import { rolesFromClaims } from "./logic";
import { forgetPushDevice } from "./push";

export type AuthState =
  | { status: "loading" }
  | { status: "signedOut" }
  | { status: "signedIn"; user: User; roles: Readonly<Record<string, Role>> };

interface AuthContextValue {
  state: AuthState;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Force a token refresh so new custom claims (an invitation just accepted) reach Firestore rules. */
  refreshRoles: () => Promise<void>;
  /**
   * Delete the signed-in account (ADR-0014): confirm the password (the server needs a recent sign-in), run
   * `account.delete`, then clear the local session. The server already dropped the push devices.
   */
  deleteAccount: (password: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Email and password sign-in, as on the dashboard. Accounts are created on the dashboard (owner or invitation). */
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
  const signOut = useCallback(async () => {
    // While still signed in: the device must stop receiving this member's pushes.
    await forgetPushDevice();
    await firebaseSignOut(auth);
  }, [auth]);
  const refreshRoles = useCallback(async () => {
    await auth.currentUser?.getIdToken(true);
  }, [auth]);

  const deleteAccount = useCallback(
    async (password: string) => {
      const user = auth.currentUser;
      if (!user?.email) throw new Error("not signed in with a password");
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
      await user.getIdToken(true); // new auth_time
      await run({ type: "account.delete" });
      await firebaseSignOut(auth);
    },
    [auth],
  );

  const value = useMemo(
    () => ({ state, signIn, signOut, refreshRoles, deleteAccount }),
    [state, signIn, signOut, refreshRoles, deleteAccount],
  );
  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const ctx = use(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

/** i18n key for a Firebase Auth error code (auth/...). */
export function authErrorKey(
  err: unknown,
):
  | "auth.errors.invalidCredentials"
  | "auth.errors.invalidEmail"
  | "auth.errors.tooManyRequests"
  | "errors.network"
  | "errors.generic" {
  const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "auth.errors.invalidCredentials";
    case "auth/invalid-email":
      return "auth.errors.invalidEmail";
    case "auth/too-many-requests":
      return "auth.errors.tooManyRequests";
    case "auth/network-request-failed":
      return "errors.network";
    default:
      return "errors.generic";
  }
}
