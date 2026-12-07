export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

export interface AppEnv {
  firebase: FirebaseConfig | null;
  /** Host of the local emulators, or null to use the real project. */
  emulatorHost: string | null;
}

type RawEnv = Partial<Record<string, string>>;

/** Firebase config and emulator choice from EXPO_PUBLIC_* values; `firebase` is null when one is missing. */
export function readEnv(env: RawEnv): AppEnv {
  const firebase = {
    apiKey: env.EXPO_PUBLIC_FIREBASE_API_KEY ?? "",
    authDomain: env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
    projectId: env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? "",
    appId: env.EXPO_PUBLIC_FIREBASE_APP_ID ?? "",
  };
  const useEmulators = env.EXPO_PUBLIC_USE_EMULATORS === "true";
  const host = env.EXPO_PUBLIC_EMULATOR_HOST?.trim() ?? "";
  return {
    firebase: Object.values(firebase).every(Boolean) ? firebase : null,
    emulatorHost: useEmulators ? (host.length > 0 ? host : "127.0.0.1") : null,
  };
}

/**
 * The values of this build. Expo inlines `process.env.EXPO_PUBLIC_*` only when each one is read by its full name
 * (https://docs.expo.dev/guides/environment-variables/), hence the explicit object.
 */
export const appEnv: AppEnv = readEnv({
  EXPO_PUBLIC_FIREBASE_API_KEY: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  EXPO_PUBLIC_FIREBASE_APP_ID: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
  EXPO_PUBLIC_USE_EMULATORS: process.env.EXPO_PUBLIC_USE_EMULATORS,
  EXPO_PUBLIC_EMULATOR_HOST: process.env.EXPO_PUBLIC_EMULATOR_HOST,
});
