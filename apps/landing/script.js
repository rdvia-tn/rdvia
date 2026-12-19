/* Rdvia validation landing — vanilla JS. */

// ===== CONFIG: replace before going live =====
// Formspree: "https://formspree.io/f/xxxxxxx" | Tally / Make / Zapier webhook URL | Google Apps Script web-app URL.
// Used only when Firebase is not configured (see firebase-config.js). Empty string = preview mode (no request is sent, success is simulated).
const FORM_ENDPOINT = "";
// Google Apps Script web apps don't return CORS headers: set true for them (response can't be read, so any send counts as success).
const FORM_NO_CORS = false;
// Google Analytics 4 measurement ID, e.g. "G-ABC123XYZ". Empty = analytics off and no consent banner.
// GA loads only after the visitor clicks "Accept" in the consent banner.
const GA_ID = "G-BFF86Z2Q9R";
const DEFAULT_LANG = "fr";
const SUPPORTED = ["en", "fr", "ar"];
const STORAGE_KEY = "rdvia_lang";
const CONSENT_KEY = "rdvia_analytics"; // "granted" | "denied"
const MIN_FILL_MS = 2000; // submits faster than this after page load are treated as bots
const OG_LOCALE = { en: "en_US", fr: "fr_FR", ar: "ar_TN" };
// ============================================

{
  const I18N = window.I18N;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let lang = DEFAULT_LANG;
  const shownErrors = {}; // fieldId -> i18n key, so errors re-translate on language switch

  // ----- Storage (may be unavailable) -----
  const store = {
    get(k = STORAGE_KEY) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(v, k = STORAGE_KEY) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }
  };

  // ----- Analytics (consent-gated) -----
  let gaLoaded = false;
  function loadGA() {
    if (gaLoaded || !GA_ID) return;
    gaLoaded = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", GA_ID);
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(GA_ID);
    document.head.appendChild(s);
  }
  function clearGACookies() {
    // GA sets cookies on the registrable domain (e.g. .example.com.tn), so try every suffix of the host;
    // the browser ignores public suffixes like .com.tn.
    const labels = location.hostname.split(".");
    const domains = [""];
    for (let i = 0; i < labels.length - 1; i++) { const d = labels.slice(i).join("."); domains.push(d, "." + d); }
    document.cookie.split(";").map((c) => c.split("=")[0].trim()).filter((n) => /^_ga/.test(n)).forEach((n) =>
      domains.forEach((d) => { document.cookie = n + "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/" + (d ? "; domain=" + d : ""); })
    );
  }
  function track(name, params = {}) {
    if (!gaLoaded) return;
    try { window.gtag("event", name, { language: lang, ...params }); } catch (e) { /* ignore */ }
  }

  // ----- Language detection: ?lang= → saved choice → browser → French -----
  function detectLang() {
    try {
      const q = new URLSearchParams(location.search).get("lang");
      if (q && SUPPORTED.includes(q)) return q;
    } catch (e) { /* ignore */ }
    const saved = store.get();
    if (saved && SUPPORTED.includes(saved)) return saved;
    const prefs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ""];
    for (const p of prefs) {
      const base = String(p).toLowerCase().slice(0, 2);
      if (SUPPORTED.includes(base)) return base;
    }
    return DEFAULT_LANG;
  }

  // ----- Icons (line icons, 24px grid, stroke set in CSS) -----
  const ICONS = [
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 14.5 14.5 9.5"/><path d="M11 6.5 12.8 4.7a4 4 0 0 1 5.7 5.7L16.7 12.2"/><path d="M13 17.5 11.2 19.3a4 4 0 0 1-5.7-5.7L7.3 11.8"/></svg>',
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 20.5l1.6-5.5A8.4 8.4 0 1 1 21 11.5Z"/><path d="M8.5 11.5h7M8.5 8.5h4.5"/></svg>',
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><path d="m9 15 2.2 2.2L15.5 13"/></svg>'
  ];
  const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

  // ----- Rendering -----
  function render() {
    const t = I18N[lang];

    $("#chat-list").innerHTML = t.chat
      .map((m) => `<li class="msg msg--${m.from === "bot" ? "bot" : "client"}"><span>${esc(m.text)}</span><time class="msg__t">${esc(m.time)}</time></li>`)
      .join("");

    $("#stats-list").innerHTML = t.stats
      .map((s) => `<li class="stat"><span class="stat__v">${esc(s.value)}</span><span class="stat__t">${esc(s.text)}</span></li>`)
      .join("");

    $("#steps-list").innerHTML = t.steps
      .map((s, i) => `<li class="step"><span class="step__icon">${ICONS[i] || ICONS[0]}</span><div><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></div></li>`)
      .join("");

    $("#trust-list").innerHTML = t.trust
      .split(" · ")
      .map((item) => `<li>${CHECK}<span>${esc(item)}</span></li>`)
      .join("");
  }

  function applyLang(next, { save = false } = {}) {
    if (!SUPPORTED.includes(next)) next = DEFAULT_LANG;
    lang = next;
    const t = I18N[lang];
    const root = document.documentElement;
    root.lang = lang;
    root.dir = lang === "ar" ? "rtl" : "ltr";

    $$("[data-i18n]").forEach((el) => { const v = t[el.dataset.i18n]; if (v != null) el.textContent = v; });
    $$("[data-i18n-placeholder]").forEach((el) => { const v = t[el.dataset.i18nPlaceholder]; if (v != null) el.placeholder = v; });
    $$("[data-i18n-aria-label]").forEach((el) => { const v = t[el.dataset.i18nAriaLabel]; if (v != null) el.setAttribute("aria-label", v); });
    $$("[data-i18n-bt]").forEach((el) => { const v = t.businessTypes[el.dataset.i18nBt]; if (v != null) el.textContent = v; });

    // Head: title, description, Open Graph
    document.title = t.metaTitle;
    const setMeta = (sel, val) => { const m = $(sel); if (m) m.setAttribute("content", val); };
    setMeta('meta[name="description"]', t.metaDescription);
    setMeta('meta[property="og:title"]', t.metaTitle);
    setMeta('meta[property="og:description"]', t.metaDescription);
    setMeta('meta[property="og:locale"]', OG_LOCALE[lang]);

    $$(".lang button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === lang)));

    // Re-translate any visible errors
    Object.entries(shownErrors).forEach(([id, key]) => { const el = $("#" + id); if (el) el.textContent = key ? t[key] : ""; });

    render();
    if (save) store.set(lang);
  }

  // ----- Language switcher -----
  $$(".lang button").forEach((b) =>
    b.addEventListener("click", () => {
      if (b.dataset.lang === lang) return;
      const from = lang;
      applyLang(b.dataset.lang, { save: true });
      track("language_switch", { from_language: from, to_language: lang });
    })
  );

  // ----- Light/dark switch (theme.js applied the saved choice before paint) -----
  // Same key and values as the dashboard at /app/: "dark", "light", or nothing to follow the system.
  const THEME_KEY = "rdvia.theme";
  const themeBtn = $(".theme");
  const systemDark = () => { try { return window.matchMedia("(prefers-color-scheme: dark)").matches; } catch (e) { return false; } };
  function showTheme() {
    const dark = document.documentElement.classList.contains("dark");
    if (themeBtn) themeBtn.setAttribute("aria-pressed", String(dark));
    const m = $('meta[name="theme-color"]');
    if (m) m.setAttribute("content", dark ? "#0B1220" : "#F4F7FB");
  }
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const dark = !document.documentElement.classList.contains("dark");
      document.documentElement.classList.toggle("dark", dark);
      // The same as the system: forget the choice, so the page follows the system again.
      try {
        if (dark === systemDark()) localStorage.removeItem(THEME_KEY);
        else localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
      } catch (e) { /* storage blocked: this visit only */ }
      showTheme();
    });
  }
  showTheme();

  // ----- CTA clicks: track + focus first field after scrolling -----
  const phone = $("#f-whatsapp");
  $$("[data-cta]").forEach((el) =>
    el.addEventListener("click", () => {
      track("cta_click", { cta_location: el.dataset.cta });
      if (el.tagName === "A") {
        setTimeout(() => {
          try { phone.focus({ preventScroll: true }); } catch (e) { phone.focus(); }
          const end = phone.value.length;
          try { phone.setSelectionRange(end, end); } catch (e) { /* ignore */ }
        }, 450);
      }
    })
  );

  // ----- Form validation -----
  const form = $("#signup-form");
  const type = $("#f-type");
  const email = $("#f-email");
  const consent = $("#f-consent");
  const honeypot = $("#f-website");
  const loadedAt = Date.now();

  function setError(input, errId, key) {
    shownErrors[errId] = key || "";
    $("#" + errId).textContent = key ? I18N[lang][key] : "";
    input.setAttribute("aria-invalid", key ? "true" : "false");
  }

  function normalizePhone(v) { return String(v).replace(/[\s\-().‎‏]/g, ""); }

  function validatePhone() {
    const n = normalizePhone(phone.value);
    let key = "";
    if (n.replace(/^\+\d{0,3}$/, "") === "") key = "errWhatsappRequired";          // empty or only a country code
    else if (!/^\+[1-9]\d{7,14}$/.test(n)) key = "errWhatsappFormat";               // E.164
    else if (n.startsWith("+216") && !/^\+216\d{8}$/.test(n)) key = "errWhatsappFormat"; // Tunisia = 8 digits
    setError(phone, "f-whatsapp-err", key);
    return !key;
  }
  function validateType() {
    const key = type.value ? "" : "errTypeRequired";
    setError(type, "f-type-err", key);
    return !key;
  }
  function validateEmail() {
    const v = email.value.trim();
    const key = v && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? "errEmail" : "";
    setError(email, "f-email-err", key);
    return !key;
  }

  function validateConsent() {
    const key = consent.checked ? "" : "errConsent";
    setError(consent, "f-consent-err", key);
    return !key;
  }

  // Validate on blur; clear as soon as a field becomes valid
  phone.addEventListener("blur", validatePhone);
  type.addEventListener("change", validateType);
  email.addEventListener("blur", validateEmail);
  phone.addEventListener("input", () => { if (shownErrors["f-whatsapp-err"]) validatePhone(); });
  email.addEventListener("input", () => { if (shownErrors["f-email-err"]) validateEmail(); });
  consent.addEventListener("change", validateConsent);

  function utm() {
    const out = {};
    try {
      const p = new URLSearchParams(location.search);
      ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].forEach((k) => { if (p.get(k)) out[k] = p.get(k); });
    } catch (e) { /* ignore */ }
    return out;
  }

  // ----- Firebase (Firestore + App Check), loaded on demand from firebase-config.js / firebase-client.js -----
  let firebaseLoad = null;
  function loadFirebase() {
    if (!firebaseLoad) {
      firebaseLoad = import("./firebase-config.js?v=__VERSION__")
        .then((cfg) => (cfg.firebaseEnabled ? import("./firebase-client.js?v=__VERSION__") : null))
        .catch((err) => { firebaseLoad = null; throw err; }); // allow a retry on the next submit
    }
    return firebaseLoad;
  }

  // Returns true when the sign-up was really stored (Firestore or FORM_ENDPOINT), false for preview / duplicates.
  async function send(payload) {
    const fb = await loadFirebase();
    if (fb) return (await fb.saveSignup(payload)) === "created";
    if (!FORM_ENDPOINT) {
      console.info("[Rdvia] Preview mode: Firebase not configured and FORM_ENDPOINT is empty, nothing sent.", payload);
      await new Promise((r) => setTimeout(r, 500));
      return false;
    }
    if (FORM_NO_CORS) {
      await fetch(FORM_ENDPOINT, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(payload) });
      return true;
    }
    const res = await fetch(FORM_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return true;
  }

  // Warm up Firebase/App Check when the visitor starts filling the form.
  form.addEventListener("focusin", () => { loadFirebase().catch(() => { /* retried on submit */ }); }, { once: true });

  const formErr = $("#form-err");
  const submitBtn = form.querySelector('button[type="submit"]');
  const submitLabel = submitBtn.querySelector("span");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    shownErrors["form-err"] = "";
    formErr.textContent = "";
    const ok = [validatePhone(), validateType(), validateEmail(), validateConsent()];
    if (ok.includes(false)) {
      const firstBad = [phone, type, email, consent][ok.indexOf(false)];
      firstBad.focus();
      return;
    }

    const payload = {
      whatsapp: normalizePhone(phone.value),
      business_type: type.value,
      business_name: $("#f-name").value.trim(),
      email: email.value.trim(),
      consent: true,
      language: lang,
      page: location.href.split("#")[0],
      referrer: document.referrer || "",
      submitted_at: new Date().toISOString(),
      ...utm()
    };

    submitBtn.disabled = true;
    submitLabel.removeAttribute("data-i18n");
    submitLabel.textContent = I18N[lang].sending;
    // Bots: honeypot filled or submitted too fast. Show success, send nothing.
    const isBot = honeypot.value !== "" || Date.now() - loadedAt < MIN_FILL_MS;
    try {
      let stored = false;
      if (isBot) await new Promise((r) => setTimeout(r, 500));
      else stored = await send(payload);
      // Only count real submissions (not bots, preview mode or duplicates)
      if (stored) track("signup_success", { business_type: payload.business_type });
      form.hidden = true;
      const ok = $("#signup-success");
      ok.hidden = false;
      ok.focus();
    } catch (err) {
      console.error("[Rdvia] submit failed", err);
      shownErrors["form-err"] = "errSubmit";
      formErr.textContent = I18N[lang].errSubmit;
    } finally {
      submitBtn.disabled = false;
      submitLabel.setAttribute("data-i18n", "cta");
      submitLabel.textContent = I18N[lang].cta;
    }
  });

  // ----- Analytics consent banner -----
  const banner = $("#cookie-banner");
  const settingsBtn = $("#cookie-settings");
  function setConsent(value) {
    const wasLoaded = gaLoaded;
    store.set(value, CONSENT_KEY);
    banner.hidden = true;
    if (value === "granted") loadGA();
    else if (wasLoaded) { clearGACookies(); location.reload(); } // stop GA that is already running
    else clearGACookies();
  }
  if (GA_ID) {
    settingsBtn.hidden = false;
    settingsBtn.addEventListener("click", () => { banner.hidden = false; $("#cookie-accept").focus(); });
    $("#cookie-accept").addEventListener("click", () => setConsent("granted"));
    $("#cookie-decline").addEventListener("click", () => setConsent("denied"));
    const choice = store.get(CONSENT_KEY);
    if (choice === "granted") loadGA();
    else if (choice !== "denied") banner.hidden = false;
  }

  // ----- Init -----
  $("#year").textContent = String(new Date().getFullYear());
  applyLang(detectLang());
}
