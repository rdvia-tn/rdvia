// Firestore + App Check client. Loaded on demand by script.js (dynamic import), never blocks first paint.
// Firebase JS SDK (modular) pinned to 13.4.0, loaded as ES modules from gstatic: app, firestore, app-check only.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getFirestore, connectFirestoreEmulator, doc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js";
import { firebaseConfig, RECAPTCHA_ENTERPRISE_SITE_KEY, EMULATOR, useEmulator, appCheckDebug } from "./firebase-config.js?v=__VERSION__";

const WRITE_TIMEOUT_MS = 10000;
// Must match firestore.rules.
const LIMITS = { business_name: 120, email: 254, page: 500, referrer: 500 };
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
const UTM_MAX = 200;

const app = initializeApp(useEmulator ? { ...firebaseConfig, projectId: EMULATOR.projectId, apiKey: "demo-key" } : firebaseConfig);

// App Check with Fraud Defense (reCAPTCHA Enterprise). Skipped against the demo emulator project: there is no real app to exchange tokens with,
// and the Firestore emulator does not enforce App Check.
if (RECAPTCHA_ENTERPRISE_SITE_KEY && !useEmulator) {
  if (appCheckDebug) {
    // Local testing against the real project: a fixed token from localStorage, or `true` to have the SDK
    // print a new one to the console. Register it in console → App Check → Apps → Manage debug tokens.
    let token = null;
    try { token = localStorage.getItem("rdvia_appcheck_debug"); } catch (e) { /* ignore */ }
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = token || true;
  }
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_ENTERPRISE_SITE_KEY), isTokenAutoRefreshEnabled: true });
}

const db = getFirestore(app);
if (useEmulator) connectFirestoreEmulator(db, EMULATOR.host, EMULATOR.port);

const clamp = (v, max) => String(v ?? "").slice(0, max);

/**
 * Store one sign-up. The document ID is the E.164 number, so a second sign-up with the same number
 * is an update, which the rules deny.
 * @returns {Promise<"created"|"duplicate">}
 */
export async function saveSignup(p) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new Error("offline");

  const data = {
    whatsapp: p.whatsapp,
    business_type: p.business_type,
    business_name: clamp(p.business_name, LIMITS.business_name),
    email: clamp(p.email, LIMITS.email),
    consent: true,
    language: p.language,
    page: clamp(p.page, LIMITS.page),
    referrer: clamp(p.referrer, LIMITS.referrer),
    created_at: serverTimestamp()
  };
  UTM_KEYS.forEach((k) => { if (p[k]) data[k] = clamp(p[k], UTM_MAX); });

  // Without a connection Firestore queues the write and never rejects, so bound the wait.
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), WRITE_TIMEOUT_MS); });
  try {
    await Promise.race([setDoc(doc(db, "waitlist", data.whatsapp), data), timeout]);
    return "created";
  } catch (err) {
    // Duplicate number (update denied). Reported as success so the form never reveals who is on the list.
    if (err && err.code === "permission-denied") return "duplicate";
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
