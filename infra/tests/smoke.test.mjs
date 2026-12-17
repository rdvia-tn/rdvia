import { describe, expect, it } from "vitest";
import { runSmokeChecks } from "../scripts/smoke-checks.mjs";

const BASE = "https://europe-west1-demo.cloudfunctions.net";
const GOOD_CSP = "default-src 'self'; object-src 'none'; frame-ancestors 'none'";

/** A deployment that behaves as expected; `overrides` breaks one endpoint. */
function fakeFetch(overrides = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET", body: init.body });
    const path = new URL(url).pathname;
    const key = `${init.method ?? "GET"} ${path}`;
    if (overrides[key]) return overrides[key]();
    const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });
    switch (key) {
      case "GET /health":
        return json(200, { status: "ok" });
      case "GET /whatsappWebhook":
        return new Response("Forbidden", { status: 403 });
      case "POST /whatsappWebhook":
      case "POST /flouciWebhook":
      case "POST /voiceAgent":
        return new Response("Invalid signature", { status: 401 });
      case "POST /api":
        return json(401, { error: { status: "UNAUTHENTICATED" } });
      case "GET /":
        return new Response("<html></html>", {
          status: 200,
          headers: { "content-security-policy": GOOD_CSP, "x-content-type-options": "nosniff" },
        });
      default:
        return new Response("not found", { status: 404 });
    }
  };
  fn.calls = calls;
  return fn;
}

describe("smoke checks", () => {
  it("pass against a healthy deployment, without sending credentials", async () => {
    const f = fakeFetch();
    const results = await runSmokeChecks({ functionsBase: `${BASE}/`, dashboardUrl: "https://demo.web.app/", fetch: f });
    expect(results).toHaveLength(7);
    expect(results.filter((r) => !r.ok)).toEqual([]);
    expect(f.calls.every((c) => !String(c.body ?? "").includes("sha256="))).toBe(true);
    expect(f.calls.some((c) => c.url.startsWith(`${BASE}/health`))).toBe(true);
  });

  it("checks that the dashboard allows the project's Google sign-in iframe", async () => {
    const csp = `${GOOD_CSP}; script-src 'self' https://apis.google.com; frame-src https://demo.firebaseapp.com/__/auth/`;
    const page = () =>
      new Response("<html></html>", {
        status: 200,
        headers: { "content-security-policy": csp, "x-content-type-options": "nosniff" },
      });
    const run = (authDomain) =>
      runSmokeChecks({
        functionsBase: BASE,
        dashboardUrl: "https://demo.web.app/",
        authDomain,
        fetch: fakeFetch({ "GET /": page }),
      });

    const sameProject = await run("demo.firebaseapp.com");
    expect(sameProject).toHaveLength(8);
    expect(sameProject.filter((r) => !r.ok)).toEqual([]);

    const otherProject = (await run("staging.firebaseapp.com")).filter((r) => !r.ok);
    expect(otherProject).toHaveLength(1);
    expect(otherProject[0].name).toContain("Google sign-in");
    expect(otherProject[0].detail).toContain("https://staging.firebaseapp.com/__/auth/");
  });

  it("skips the dashboard check without a dashboard URL", async () => {
    const results = await runSmokeChecks({ functionsBase: BASE, fetch: fakeFetch() });
    expect(results).toHaveLength(6);
  });

  it.each([
    ["GET /health", () => new Response(JSON.stringify({ status: "degraded" }), { status: 503 }), "health"],
    ["GET /whatsappWebhook", () => new Response("challenge", { status: 200 }), "verify token"],
    ["POST /whatsappWebhook", () => new Response("EVENT_RECEIVED", { status: 200 }), "unsigned POST"],
    ["POST /api", () => new Response("{}", { status: 200 }), "anonymous"],
    ["GET /", () => new Response("<html></html>", { status: 200 }), "security headers"],
  ])("fail when %s misbehaves", async (key, response, name) => {
    const results = await runSmokeChecks({
      functionsBase: BASE,
      dashboardUrl: "https://demo.web.app/",
      fetch: fakeFetch({ [key]: response }),
    });
    const failed = results.filter((r) => !r.ok);
    expect(failed).toHaveLength(1);
    expect(failed[0].name).toContain(name);
  });

  it("reports network errors as failures instead of throwing", async () => {
    const results = await runSmokeChecks({
      functionsBase: BASE,
      fetch: fakeFetch({
        "GET /health": () => {
          throw new Error("ECONNREFUSED");
        },
      }),
    });
    expect(results.find((r) => r.name.startsWith("health"))).toMatchObject({ ok: false, detail: "ECONNREFUSED" });
  });
});
