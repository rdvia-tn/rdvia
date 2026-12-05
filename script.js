/* Rdvia validation landing — vanilla JS. */

// ===== CONFIG: replace before going live =====
// Formspree: "https://formspree.io/f/xxxxxxx" | Tally / Make / Zapier webhook URL | Google Apps Script web-app URL.
// Empty string = preview mode (no request is sent, success is simulated).
const FORM_ENDPOINT = "";
// Google Apps Script web apps don't return CORS headers: set true for them (response can't be read, so any send counts as success).
const FORM_NO_CORS = false;
const DEFAULT_LANG = "fr";
const SUPPORTED = ["en", "fr", "ar"];
const STORAGE_KEY = "rdvia_lang";
const OG_LOCALE = { en: "en_US", fr: "fr_FR", ar: "ar_TN" };
// ============================================

{
  const I18N = window.I18N;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let lang = DEFAULT_LANG;
  const shownErrors = {}; // fieldId -> i18n key, so errors re-translate on language switch

  // ----- Analytics -----
  function track(name, params = {}) {
    try { if (typeof window.gtag === "function") window.gtag("event", name, { language: lang, ...params }); } catch (e) { /* ignore */ }
  }

  // ----- Storage (may be unavailable) -----
  const store = {
    get() { try { return localStorage.getItem(STORAGE_KEY); } catch (e) { return null; } },
    set(v) { try { localStorage.setItem(STORAGE_KEY, v); } catch (e) { /* ignore */ } }
  };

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

  // ----- Icons (simple line icons) -----
  const ICONS = [
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 14.5 14.5 9.5"/><path d="M11 6.5 12.8 4.7a4 4 0 0 1 5.7 5.7L16.7 12.2"/><path d="M13 17.5 11.2 19.3a4 4 0 0 1-5.7-5.7L7.3 11.8"/></svg>',
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 20.5l1.6-5.5A8.4 8.4 0 1 1 21 11.5Z"/><path d="M8.5 11.5h7M8.5 8.5h4.5"/></svg>',
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><path d="m9 15 2.2 2.2L15.5 13"/></svg>'
  ];

  // ----- Rendering -----
  function render() {
    const t = I18N[lang];

    $("#chat-list").innerHTML = t.chat
      .map((m) => `<li class="msg msg--${m.from === "bot" ? "bot" : "client"}">${esc(m.text)}</li>`)
      .join("");

    $("#stats-list").innerHTML = t.stats
      .map((s) => `<li class="stat"><span class="stat__v">${esc(s.value)}</span><span class="stat__t">${esc(s.text)}</span></li>`)
      .join("");

    $("#steps-list").innerHTML = t.steps
      .map((s, i) => `<li class="step"><div class="step__icon">${ICONS[i] || ICONS[0]}</div><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></li>`)
      .join("");

    // TODO replace with real interview quotes (edit i18n.js).
    $("#quotes-list").innerHTML = t.testimonials
      .map((q) => `<li><figure class="quote"><blockquote>${esc(q.quote)}</blockquote><figcaption><strong>${esc(q.who)}</strong>${esc(q.role)}</figcaption></figure></li>`)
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

  // Validate on blur; clear as soon as a field becomes valid
  phone.addEventListener("blur", validatePhone);
  type.addEventListener("change", validateType);
  email.addEventListener("blur", validateEmail);
  phone.addEventListener("input", () => { if (shownErrors["f-whatsapp-err"]) validatePhone(); });
  email.addEventListener("input", () => { if (shownErrors["f-email-err"]) validateEmail(); });

  function utm() {
    const out = {};
    try {
      const p = new URLSearchParams(location.search);
      ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].forEach((k) => { if (p.get(k)) out[k] = p.get(k); });
    } catch (e) { /* ignore */ }
    return out;
  }

  async function send(payload) {
    if (!FORM_ENDPOINT) {
      console.info("[Rdvia] Preview mode: FORM_ENDPOINT is empty, nothing sent.", payload);
      await new Promise((r) => setTimeout(r, 500));
      return;
    }
    if (FORM_NO_CORS) {
      await fetch(FORM_ENDPOINT, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(payload) });
      return;
    }
    const res = await fetch(FORM_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
  }

  const formErr = $("#form-err");
  const submitBtn = form.querySelector('button[type="submit"]');
  const submitLabel = submitBtn.querySelector("span");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    shownErrors["form-err"] = "";
    formErr.textContent = "";
    const ok = [validatePhone(), validateType(), validateEmail()];
    if (ok.includes(false)) {
      const firstBad = [phone, type, email][ok.indexOf(false)];
      firstBad.focus();
      return;
    }

    const payload = {
      whatsapp: normalizePhone(phone.value),
      business_type: type.value,
      business_name: $("#f-name").value.trim(),
      email: email.value.trim(),
      language: lang,
      page: location.href.split("#")[0],
      referrer: document.referrer || "",
      submitted_at: new Date().toISOString(),
      ...utm()
    };

    submitBtn.disabled = true;
    submitLabel.removeAttribute("data-i18n");
    submitLabel.textContent = I18N[lang].sending;
    try {
      await send(payload);
      track("signup_success", { business_type: payload.business_type });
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

  // ----- Init -----
  $("#year").textContent = String(new Date().getFullYear());
  applyLang(detectLang());
}
