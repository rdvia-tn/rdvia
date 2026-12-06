import { FUNCTIONS_REGION } from "@rdvia/shared";
import { initializeApp, type FirebaseApp } from "firebase/app";
import {
  browserLocalPersistence,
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

function init(): FirebaseServices | null {
  const config = readConfig(import.meta.env);
  if (!config) return null;
  const app = initializeApp(config);
  // initializeAuth without the popup/redirect resolver: email/password only, no auth iframe (strict CSP).
  const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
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
