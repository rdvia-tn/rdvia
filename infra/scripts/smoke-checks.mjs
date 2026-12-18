// Black-box checks of a deployed environment (ADR-0013), run by the deploy workflow after each deploy. They read
// nothing and write nothing: every request is either a health read or one the server must refuse.
import { randomUUID } from "node:crypto";

/**
 * @param {{ functionsBase: string, dashboardUrl?: string | null, authDomain?: string | null, fetch?: typeof fetch }} options
 * @returns {Promise<{ name: string, ok: boolean, detail: string }[]>}
 */
export async function runSmokeChecks({ functionsBase, dashboardUrl = null, authDomain = null, fetch: doFetch = fetch }) {
  const base = functionsBase.replace(/\/+$/, "");
  const checks = [
    {
      name: "health answers 200 with status ok",
      run: async () => {
        const res = await doFetch(`${base}/health`, { headers: { accept: "application/json" } });
        const body = await res.json().catch(() => null);
        return [res.status === 200 && body?.status === "ok", `HTTP ${res.status}, status ${body?.status ?? "?"}`];
      },
    },
    {
      name: "WhatsApp webhook refuses a wrong verify token",
      run: async () => {
        const q = new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": randomUUID(), "hub.challenge": "1" });
        const res = await doFetch(`${base}/whatsappWebhook?${q}`);
        return [res.status === 403, `HTTP ${res.status}`];
      },
    },
    {
      name: "WhatsApp webhook refuses an unsigned POST",
      run: async () => {
        const res = await doFetch(`${base}/whatsappWebhook`, post({ object: "whatsapp_business_account", entry: [] }));
        return [res.status === 401, `HTTP ${res.status}`];
      },
    },
    {
      name: "payment webhook refuses an unsigned POST",
      run: async () => {
        const res = await doFetch(`${base}/flouciWebhook`, post({}));
        return [res.status === 401, `HTTP ${res.status}`];
      },
    },
    {
      name: "voice agent refuses an unsigned POST",
      run: async () => {
        const res = await doFetch(`${base}/voiceAgent`, post({}));
        return [res.status === 401, `HTTP ${res.status}`];
      },
    },
    {
      name: "api refuses an anonymous command",
      run: async () => {
        const res = await doFetch(`${base}/api`, post({ data: { type: "business.create", profile: {} } }));
        return [res.status === 401, `HTTP ${res.status}`];
      },
    },
  ];
  if (dashboardUrl) {
    checks.push({
      name: "dashboard is served with its security headers",
      run: async () => {
        const res = await doFetch(dashboardUrl, { redirect: "follow" });
        const csp = res.headers.get("content-security-policy") ?? "";
        const ok =
          res.status === 200 &&
          csp.includes("frame-ancestors 'none'") &&
          csp.includes("object-src 'none'") &&
          res.headers.get("x-content-type-options") === "nosniff";
        return [ok, `HTTP ${res.status}, CSP ${csp ? "present" : "missing"}`];
      },
    });
  }
  if (dashboardUrl && authDomain) {
    checks.push({
      // firebase.json names the auth iframe of each project it is deployed to; a project missing there would lose
      // Google sign-in without any other sign (ADR-0017).
      name: "dashboard allows Google sign-in for this project",
      run: async () => {
        const res = await doFetch(dashboardUrl, { redirect: "follow" });
        const csp = res.headers.get("content-security-policy") ?? "";
        const ok =
          cspSources(csp, "script-src").includes("https://apis.google.com") &&
          cspSources(csp, "frame-src").some((source) => source.startsWith(`https://${authDomain}/`));
        return [ok, ok ? `auth iframe of ${authDomain} allowed` : `CSP must allow https://${authDomain}/__/auth/`];
      },
    });
  }

  const results = [];
  for (const check of checks) {
    try {
      const [ok, detail] = await check.run();
      results.push({ name: check.name, ok, detail });
    } catch (err) {
      results.push({ name: check.name, ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}

/** Sources of one CSP directive, e.g. ("…; frame-src a b", "frame-src") → ["a", "b"]. */
function cspSources(csp, directive) {
  for (const part of csp.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name === directive) return sources;
  }
  return [];
}

function post(body) {
  return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}
