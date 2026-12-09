// WhatsApp Business Management API helpers for the pilot scripts (ADR-0014). Every endpoint and field used here is
// from Meta's docs; check them again when changing the Graph version:
// - templates: https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-account/message-template-api
// - components and examples: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components
// - phone numbers: https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/whatsapp-business-account-phone-number-api
// The access token is sent in the Authorization header only, and never printed.

/** Template names: lowercase alphanumeric and underscores, at most 512 characters (Meta). */
const NAME = /^[a-z0-9_]{1,512}$/;
/** Body text limit (Meta: "Maximum of 1024 characters"). */
const BODY_MAX = 1024;
/** Languages the functions send in (client preferredLanguage). */
export const LANGUAGES = ["fr", "ar", "en"];

/** Problems in templates.json, as messages (empty when valid). */
export function validateTemplates(defs) {
  const errors = [];
  for (const t of defs.templates ?? []) {
    if (!NAME.test(t.name ?? "")) errors.push(`${t.name}: invalid name`);
    if (!["UTILITY", "MARKETING", "AUTHENTICATION"].includes(t.category)) errors.push(`${t.name}: invalid category`);
    for (const lang of LANGUAGES) {
      const l = t.languages?.[lang];
      if (!l) {
        errors.push(`${t.name}/${lang}: missing`);
        continue;
      }
      const used = [...l.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
      const expected = t.params.map((_, i) => i + 1);
      if ([...new Set(used)].sort((a, b) => a - b).join() !== expected.join()) {
        errors.push(`${t.name}/${lang}: body must use {{1}}..{{${t.params.length}}} once each`);
      }
      if (used.length !== t.params.length) errors.push(`${t.name}/${lang}: a parameter is repeated`);
      if (l.body.length > BODY_MAX) errors.push(`${t.name}/${lang}: body longer than ${BODY_MAX} characters`);
      if (l.example?.length !== t.params.length || l.example.some((v) => !v)) {
        errors.push(`${t.name}/${lang}: one non-empty example per parameter`);
      }
    }
  }
  return errors;
}

/** Body of POST /{WABA-ID}/message_templates for one template in one language (positional parameters). */
export function templatePayload(t, lang) {
  const l = t.languages[lang];
  return {
    name: t.name,
    language: lang,
    category: t.category,
    components: [{ type: "BODY", text: l.body, example: { body_text: [l.example] } }],
  };
}

/** Minimal Graph API client. Errors carry Meta's message and code, never the token. */
export function graphClient({ token, version, baseUrl = "https://graph.facebook.com", fetch: doFetch = fetch }) {
  if (!token) throw new Error("WHATSAPP_ACCESS_TOKEN is not set");
  if (!/^v\d+\.\d+$/.test(version ?? "")) throw new Error(`invalid Graph version ${version}`);
  const root = `${baseUrl.replace(/\/+$/, "")}/${version}`;
  const headers = { authorization: `Bearer ${token}` };
  async function send(url, init) {
    const res = await doFetch(url, { ...init, headers: { ...headers, ...init?.headers } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = body?.error ?? {};
      throw new Error(`Graph API ${res.status}: ${e.message ?? "request failed"}${e.code ? ` (code ${e.code})` : ""}`);
    }
    return body;
  }
  return {
    get: (path, params = {}) => send(`${root}/${path}?${new URLSearchParams(params)}`),
    getUrl: (url) => {
      if (!url.startsWith(`${baseUrl.replace(/\/+$/, "")}/`)) throw new Error("refusing to follow a foreign URL");
      return send(url);
    },
    post: (path, body) =>
      send(`${root}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  };
}

const TEMPLATE_FIELDS = "name,language,status,category,rejected_reason,quality_score";

/** Every template of the WhatsApp Business Account (follows `paging.next`). */
export async function listTemplates(client, wabaId) {
  const all = [];
  let page = await client.get(`${wabaId}/message_templates`, { fields: TEMPLATE_FIELDS, limit: "100" });
  for (;;) {
    all.push(...(page.data ?? []));
    if (!page.paging?.next) return all;
    page = await client.getUrl(page.paging.next);
  }
}

/**
 * One row per template and language of templates.json, with Meta's status: APPROVED, PENDING, REJECTED, PAUSED, …
 * or MISSING when it was never submitted. Only APPROVED templates can be sent.
 */
export function templateStatus(defs, existing) {
  return defs.templates.flatMap((t) =>
    LANGUAGES.map((lang) => {
      const found = existing.find((e) => e.name === t.name && e.language === lang);
      return {
        name: t.name,
        language: lang,
        status: found?.status ?? "MISSING",
        category: found?.category ?? null,
        reason: found?.rejected_reason && found.rejected_reason !== "NONE" ? found.rejected_reason : null,
        quality: found?.quality_score?.score ?? null,
      };
    }),
  );
}

const PHONE_FIELDS = "display_phone_number,verified_name,quality_rating,code_verification_status,name_status,status";

/** The business phone number as Meta sees it. */
export function getPhoneNumber(client, phoneNumberId) {
  return client.get(phoneNumberId, { fields: PHONE_FIELDS });
}

/**
 * Checks on a phone number record. Meta: the number "must have a status of connected in order to send and receive
 * messages"; the code is verified before registration; the display name is reviewed separately.
 */
export function phoneChecks(phone) {
  return [
    check("number is CONNECTED", phone.status === "CONNECTED", `status ${phone.status ?? "?"}`),
    check(
      "number is verified",
      phone.code_verification_status === "VERIFIED",
      `code_verification_status ${phone.code_verification_status ?? "?"}`,
    ),
    check(
      "display name is approved",
      ["APPROVED", "AVAILABLE_WITHOUT_REVIEW"].includes(phone.name_status),
      `name_status ${phone.name_status ?? "?"}`,
    ),
    check("quality rating is not RED", phone.quality_rating !== "RED", `quality_rating ${phone.quality_rating ?? "?"}`, "warn"),
  ];
}

/** A check result: `level` is what a failure means (fail blocks the pilot, warn needs a look). */
export function check(name, ok, detail, level = "fail") {
  return { name, ok: Boolean(ok), detail, level };
}
