// The log-based metrics in infra/terraform/metrics.tf count exact `jsonPayload.message` strings. Renaming a log
// line would break its metric (and its alert or SLO) without any error, so check that every counted message is
// still logged somewhere in the functions.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// fileURLToPath, not URL.pathname: on Windows the pathname is "/C:/..." and readdirSync cannot open it.
const SRC = fileURLToPath(new URL(".", import.meta.url));
const METRICS_TF = new URL("../../../infra/terraform/metrics.tf", import.meta.url);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") ? [path] : [];
  });
}

const code = sources(SRC)
  .map((f) => readFileSync(f, "utf8"))
  .join("\n");
const counted = [...readFileSync(METRICS_TF, "utf8").matchAll(/jsonPayload\.message=\\"([^"\\]+)\\"/g)].map(
  (m) => m[1] ?? "",
);

describe("log-based metric contract", () => {
  it("reads the counted messages from metrics.tf", () => {
    expect(counted).toEqual(
      expect.arrayContaining([
        "dead letter",
        "reminder sent",
        "reminder failed",
        "reminder missed",
        "payment amount mismatch",
        "rate limited",
      ]),
    );
  });

  it.each([...new Set(counted)])("logs %j", (message) => {
    const logged = new RegExp(`\\.(info|warn|error)\\(\\s*"${message}"`);
    expect(code).toMatch(logged);
  });

  it("logs dead letters and rate limits with the label fields the metrics extract", () => {
    expect(code).toMatch(/\.error\("dead letter", \{ queue,/);
    expect(code).toMatch(/\.warn\("rate limited"/);
  });

  it("logs the reminder timeliness the delivery SLO reads", () => {
    expect(readFileSync(METRICS_TF, "utf8")).toMatch(/jsonPayload\.timeliness=\\"on_time\\"/);
    expect(code).toMatch(/timeliness: reminderTimeliness\(/);
  });
});
