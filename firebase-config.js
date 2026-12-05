// Firebase web config. Public by design (it identifies the project; it is not a secret).
// Paste the values from Firebase console → Project settings → Your apps → Web app → "Config".
// While any value still starts with "REPLACE_WITH", the live site falls back to FORM_ENDPOINT / preview mode (script.js).
export const firebaseConfig = {
  apiKey: "REPLACE_WITH_API_KEY",
  authDomain: "REPLACE_WITH_PROJECT_ID.firebaseapp.com",
  projectId: "REPLACE_WITH_PROJECT_ID",
  storageBucket: "REPLACE_WITH_PROJECT_ID.firebasestorage.app",
  messagingSenderId: "REPLACE_WITH_SENDER_ID",
  appId: "REPLACE_WITH_APP_ID"
};

// reCAPTCHA v3 site key used by App Check (console → App Check → Apps → your web app). Empty = App Check off.
export const RECAPTCHA_V3_SITE_KEY = "";

// Local development: on localhost/127.0.0.1 the page writes to the Firestore emulator (npm run dev).
// Add ?prod=1 to the local URL to write to the real project instead (uses an App Check debug token).
export const EMULATOR = { projectId: "demo-rdvia", host: "127.0.0.1", port: 8080 };

export const isConfigured = !Object.values(firebaseConfig).some((v) => String(v).includes("REPLACE_WITH"));
const isLocalHost = ["localhost", "127.0.0.1"].includes(location.hostname);
export const useEmulator = isLocalHost && !new URLSearchParams(location.search).has("prod");
export const appCheckDebug = isLocalHost;

// True when sign-ups should go to Firestore (real project, or the local emulator).
export const firebaseEnabled = useEmulator || isConfigured;
