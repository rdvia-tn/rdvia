import type { Role } from "@rdvia/shared";
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  onIdTokenChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updatePassword,
  updateProfile,
  type Auth,
  type User,
} from "firebase/auth";
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { currentLanguage } from "../i18n";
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
  /**
   * Sign in with a Google account in a pop-up window; the first time, this creates the account (ADR-0017).
   * Resolves false when the user closed the window: nothing to report.
   */
  signInWithGoogle: () => Promise<boolean>;
  signOut: () => Promise<void>;
  /** Force a token refresh so new custom claims (a business just created) reach Firestore rules. */
  refreshRoles: () => Promise<void>;
  /**
   * Sign in again with the password (destructive commands need a recent sign-in, ADR-0014), then refresh the ID
   * token so its `auth_time` is new. Rejects with Firebase's `auth/wrong-password` or `auth/invalid-credential`.
   */
  confirmPassword: (password: string) => Promise<void>;
  /**
   * The same for an account without a password: sign in with Google again. Resolves false when the user closed the
   * window; rejects with `auth/user-mismatch` when they picked another Google account.
   */
  confirmWithGoogle: () => Promise<boolean>;
  /**
   * Change the name Firebase Auth keeps with the account (profile page). The member sees it; team lists show emails.
   * An empty name removes it. https://firebase.google.com/docs/auth/web/manage-users#update_a_users_profile
   */
  updateName: (name: string) => Promise<void>;
  /**
   * Change the password. Signs in again with the current one first, because Firebase only sets a password after a
   * recent sign-in. Rejects like `confirmPassword`, or with `auth/weak-password`. Other devices are signed out:
   * a password change ends their sessions (https://firebase.google.com/docs/auth/admin/manage-sessions).
   * https://firebase.google.com/docs/auth/web/manage-users#set_a_users_password
   */
  changePassword: (current: string, next: string) => Promise<void>;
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

/** Firebase Auth codes for a Google window the user closed, or replaced by clicking again. */
const POPUP_DISMISSED = new Set(["auth/popup-closed-by-user", "auth/cancelled-popup-request", "auth/user-cancelled"]);

/** Run a pop-up flow. False when the user closed the window instead of finishing: that is not an error. */
export async function popupCompleted(flow: () => Promise<unknown>): Promise<boolean> {
  try {
    await flow();
    return true;
  } catch (err) {
    const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";
    if (POPUP_DISMISSED.has(code)) return false;
    throw err;
  }
}

/**
 * Google provider for a pop-up. The Google window follows the app's language (`Auth.languageCode`), and
 * `login_hint` preselects an account (https://firebase.google.com/docs/auth/web/google-signin).
 */
function googleProvider(auth: Auth, loginHint?: string | null): GoogleAuthProvider {
  auth.languageCode = currentLanguage();
  const provider = new GoogleAuthProvider();
  if (loginHint) provider.setCustomParameters({ login_hint: loginHint });
  return provider;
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
  // Not async: the pop-up has to open in the same task as the click, or browsers block it.
  const signInWithGoogle = useCallback(() => popupCompleted(() => signInWithPopup(auth, googleProvider(auth))), [auth]);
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

  const confirmWithGoogle = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) throw new Error("not signed in");
    const done = await popupCompleted(() => reauthenticateWithPopup(user, googleProvider(auth, user.email)));
    if (done) await user.getIdToken(true);
    return done;
  }, [auth]);

  const updateName = useCallback(
    async (name: string) => {
      const user = auth.currentUser;
      if (!user) throw new Error("not signed in");
      await updateProfile(user, { displayName: name });
      // The user object is changed in place: a new state object makes the screens that show the name render again.
      setState((prev) => (prev.status === "signedIn" ? { ...prev } : prev));
    },
    [auth],
  );

  const changePassword = useCallback(
    async (current: string, next: string) => {
      const user = auth.currentUser;
      if (!user?.email) throw new Error("not signed in with a password");
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, current));
      await updatePassword(user, next);
    },
    [auth],
  );

  const value = useMemo(
    () => ({
      state,
      signIn,
      signUp,
      signInWithGoogle,
      signOut,
      refreshRoles,
      confirmPassword,
      confirmWithGoogle,
      updateName,
      changePassword,
    }),
    [
      state,
      signIn,
      signUp,
      signInWithGoogle,
      signOut,
      refreshRoles,
      confirmPassword,
      confirmWithGoogle,
      updateName,
      changePassword,
    ],
  );
  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const ctx = use(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
