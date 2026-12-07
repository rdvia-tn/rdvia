import AsyncStorage from "@react-native-async-storage/async-storage";
import { FUNCTIONS_REGION } from "@rdvia/shared";
import { initializeApp, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, getReactNativePersistence, initializeAuth, type Auth } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore, type Firestore } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions, type Functions } from "firebase/functions";
import { appEnv } from "./config";

/** Emulator ports, as in firebase.json → emulators. */
const PORTS = { auth: 9099, firestore: 8080, functions: 5001 };

export interface FirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  functions: Functions;
}

function init(): FirebaseServices | null {
  const config = appEnv.firebase;
  if (!config) return null;
  const app = initializeApp(config);
  // The session survives app restarts through AsyncStorage (Firebase JS SDK, React Native build).
  const auth = initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) });
  const db = getFirestore(app);
  const functions = getFunctions(app, FUNCTIONS_REGION);
  const host = appEnv.emulatorHost;
  if (host) {
    connectAuthEmulator(auth, `http://${host}:${String(PORTS.auth)}`, { disableWarnings: true });
    connectFirestoreEmulator(db, host, PORTS.firestore);
    connectFunctionsEmulator(functions, host, PORTS.functions);
  }
  return { app, auth, db, functions };
}

/** Null when the build has no Firebase config: the app then shows a configuration message. */
export const firebase: FirebaseServices | null = init();

export function services(): FirebaseServices {
  if (!firebase) throw new Error("Firebase is not configured");
  return firebase;
}
