import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// One site serves the landing page at / and the owner app at /app/ (ADR-0018). Each path must get exactly one
// Content-Security-Policy: a browser enforces every policy it receives, so two would block the app.
const config = JSON.parse(readFileSync(new URL("../../firebase.json", import.meta.url), "utf8"));
const site = config.hosting.find((h) => h.target === "landing");
const cspRules = site.headers.filter((rule) => rule.headers.some((h) => h.key === "Content-Security-Policy"));
const csp = (rule) => rule.headers.find((h) => h.key === "Content-Security-Policy").value;

/** The policies sent for a path. Policy rules use `regex` (RE2; these patterns read the same in JavaScript). */
function policiesFor(path) {
  return cspRules.filter((rule) => {
    if (!rule.regex) throw new Error(`Give CSP rules a regex, not a glob, so this test can check them: ${rule.source}`);
    return new RegExp(rule.regex).test(path);
  });
}

const landingPaths = ["/", "/index.html", "/style.css", "/favicon.svg", "/a", "/ap", "/apple", "/apps", "/x/app/"];
const appPaths = ["/app", "/app/", "/app/agenda", "/app/inbox/c1", "/app/assets/index-abc.js", "/app/join"];

describe("firebase.json hosting: one site, two policies", () => {
  it("sends exactly one policy for every path", () => {
    for (const path of [...landingPaths, ...appPaths]) expect(policiesFor(path), path).toHaveLength(1);
  });

  it("sends the app's policy under /app and the landing page's everywhere else", () => {
    const appPolicy = csp(policiesFor("/app/")[0]);
    expect(appPolicy).toContain("https://identitytoolkit.googleapis.com"); // sign-in
    for (const path of appPaths) expect(csp(policiesFor(path)[0]), path).toBe(appPolicy);
    for (const path of landingPaths) expect(csp(policiesFor(path)[0]), path).not.toBe(appPolicy);
  });

  it("serves the app for every route under /app", () => {
    expect(site.rewrites).toContainEqual({ source: "/app/**", destination: "/app/index.html" });
  });
});
