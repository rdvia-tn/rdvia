import { FUNCTIONS_REGION } from "@rdvia/shared";
import { initializeApp, type FirebaseApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  connectAuthEmulator,
  indexedDBLocalPersistence,
  initializeAuth,
  type Auth,
} from "firebase/auth";
import { connectFirestoreEmulator, getFirestore, type Firestore } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions, type Functions } from "firebase/functions";

/** Emulator ports, as in firebase.json → emulators. */
const EMULATORS = { host: "127.0.0.1", auth: 9099, firestore: 8080, functions: 5001 };

export interface FirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  functions: Functions;
}

/** Firebase web config from VITE_* variables, or null when one is missing (see .env.example). */
export function readConfig(env: ImportMetaEnv): Record<"apiKey" | "authDomain" | "projectId" | "appId", string> | null {
  const config = {
    apiKey: env.VITE_FIREBASE_API_KEY ?? "",
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN ?? "",
    projectId: env.VITE_FIREBASE_PROJECT_ID ?? "",
    appId: env.VITE_FIREBASE_APP_ID ?? "",
  };
  return Object.values(config).every(Boolean) ? config : null;
}

declare global {
  var FIREBASE_APPCHECK_DEBUG_TOKEN: boolean | string | undefined;
}

/**
 * App Check with reCAPTCHA Enterprise (https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider),
 * when VITE_APPCHECK_SITE_KEY is set. Must start before any other Firebase service. On a dev build against a real
 * project, VITE_APPCHECK_DEBUG=true prints a debug token in the console to register in Firebase console → App Check
 * (https://firebase.google.com/docs/app-check/web/debug-provider); never set it in production builds.
 */
export function startAppCheck(app: FirebaseApp, env: ImportMetaEnv): boolean {
  const siteKey = env.VITE_APPCHECK_SITE_KEY;
  if (!siteKey || env.VITE_USE_EMULATORS === "true") return false;
  if (env.DEV && env.VITE_APPCHECK_DEBUG === "true") globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true });
  return true;
}

function init(): FirebaseServices | null {
  const config = readConfig(import.meta.env);
  if (!config) return null;
  const app = initializeApp(config);
  startAppCheck(app, import.meta.env);
  // The pop-up resolver is there for Google sign-in (ADR-0017). Given here, as getAuth() does, the SDK opens its
  // helper iframe at start on mobile browsers, so the Google window opens right on the click. The cost is that
  // extra load at start (https://firebase.google.com/docs/auth/web/custom-dependencies).
  const auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
    popupRedirectResolver: browserPopupRedirectResolver,
  });
  const db = getFirestore(app);
  const functions = getFunctions(app, FUNCTIONS_REGION);
  if (import.meta.env.VITE_USE_EMULATORS === "true") {
    connectAuthEmulator(auth, `http://${EMULATORS.host}:${String(EMULATORS.auth)}`, { disableWarnings: true });
    connectFirestoreEmulator(db, EMULATORS.host, EMULATORS.firestore);
    connectFunctionsEmulator(functions, EMULATORS.host, EMULATORS.functions);
  }
  return { app, auth, db, functions };
}

/** Null when the build has no Firebase config: the app then shows a configuration message. */
export const firebase: FirebaseServices | null = init();

export function services(): FirebaseServices {
  if (!firebase) throw new Error("Firebase is not configured");
  return firebase;
}
