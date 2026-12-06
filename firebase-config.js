// Firebase web config. Public by design (it identifies the project; it is not a secret).
// Paste the values from Firebase console → Project settings → Your apps → Web app → "Config".
// While any value still starts with "REPLACE_WITH", the live site falls back to FORM_ENDPOINT / preview mode (script.js).
export const firebaseConfig = {
  apiKey: "AIzaSyCqLUyluFKA96SPbepxjNLz0a5BE_cn3AY",
  authDomain: "rdvia-b824f.firebaseapp.com",
  projectId: "rdvia-b824f",
  storageBucket: "rdvia-b824f.firebasestorage.app",
  messagingSenderId: "764247795642",
  appId: "1:764247795642:web:f5c335d1e272a0a98b1f83"
};

// Fraud Defense (reCAPTCHA Enterprise) site key used by App Check. Empty = App Check off.
// Google Cloud console → Security → Fraud Defense → Keys (the key registered in Firebase console → App Check).
export const RECAPTCHA_ENTERPRISE_SITE_KEY = "6LdNNUAuAAAAAMKRvn5Do8k96TZZ9Dsd4KhfNjKd";

// Local development: on localhost/127.0.0.1 the page writes to the Firestore emulator (npm run dev).
// Add ?prod=1 to the local URL to write to the real project instead (uses an App Check debug token).
export const EMULATOR = { projectId: "demo-rdvia", host: "127.0.0.1", port: 8080 };

export const isConfigured = !Object.values(firebaseConfig).some((v) => String(v).includes("REPLACE_WITH"));
const isLocalHost = ["localhost", "127.0.0.1"].includes(location.hostname);
export const useEmulator = isLocalHost && !new URLSearchParams(location.search).has("prod");
export const appCheckDebug = isLocalHost;

// True when sign-ups should go to Firestore (real project, or the local emulator).
export const firebaseEnabled = useEmulator || isConfigured;
