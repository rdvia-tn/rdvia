import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// What a project needs in the repo before deploy.yml can serve it (ADR-0025). The cloud side is created by hand:
// docs/runbooks/staging-setup.md.
const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const firebaserc = JSON.parse(read(".firebaserc"));
const projects = [...new Set(Object.values(firebaserc.projects))].filter((id) => !id.startsWith("demo-"));
const site = JSON.parse(read("firebase.json")).hosting.find((h) => h.target === "landing");

/** Names declared with defineString / defineBoolean / defineInt: the CLI needs a value for each in CI. */
const parameters = [...read("services/functions/src/index.ts").matchAll(/define(?:String|Boolean|Int)\("([A-Z_]+)"/g)].map(
  (m) => m[1],
);

it("knows production and staging", () => {
  expect(projects).toEqual(["rdvia-b824f", "rdvia-staging"]);
  expect(parameters.length).toBeGreaterThan(10);
});

describe.each(projects)("%s", (project) => {
  it("has a Hosting site for the landing page and the app", () => {
    expect(firebaserc.targets[project].hosting.landing).toHaveLength(1);
  });

  it("may open its own Google sign-in page", () => {
    const policies = site.headers.flatMap((rule) => rule.headers).filter((h) => h.key === "Content-Security-Policy");
    const frames = policies.map((h) => h.value.split("frame-src ")[1].split(";")[0]);
    expect(frames.filter((f) => f.split(" ").includes(`https://${project}.firebaseapp.com/__/auth/`))).toHaveLength(1);
  });

  it("has a value for every functions parameter, and none that points at another project", () => {
    const file = `services/functions/.env.${project}`;
    expect(existsSync(new URL(file, root)), file).toBe(true);
    const values = Object.fromEntries(
      read(file)
        .split("\n")
        .filter((line) => /^[A-Z_]+=/.test(line))
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
    expect(Object.keys(values).sort()).toEqual([...parameters].sort());
    for (const other of projects.filter((p) => p !== project)) {
      expect(Object.values(values).join("\n")).not.toContain(other);
    }
  });
});

// Without landing-config.mjs a staging site writes its waitlist sign-ups to production's database.
it("deploy.yml points the landing page at the project before it deploys", () => {
  const text = read(".github/workflows/deploy.yml");
  const order = ["node infra/scripts/assemble-site.mjs", "node infra/scripts/landing-config.mjs", "firebase deploy --only"];
  const positions = order.map((command) => text.search(new RegExp(`^ +${command}`, "m")));
  expect(positions).not.toContain(-1);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
});

describe("infra/terraform/bootstrap", () => {
  const accounts = [
    ...read("infra/terraform/bootstrap/github.tf").matchAll(/workflow\s+= "([\w-]+\.yml)"\s+variable\s+= "(\w+)"/g),
  ].map(([, workflow, variable]) => ({ workflow, variable }));

  it("has one account per workflow that signs in to Google", () => {
    expect(accounts.map((a) => a.workflow).sort()).toEqual([
      "deploy.yml",
      "platform-admin.yml",
      "terraform.yml",
      "voice-image.yml",
    ]);
  });

  // Renaming a workflow file or a variable on one side only would make every sign-in fail.
  it.each(accounts)("$workflow reads $variable and signs in from main only", ({ workflow, variable }) => {
    const text = read(`.github/workflows/${workflow}`);
    expect(text).toContain(`service_account: \${{ vars.${variable} }}`);
    expect(text).toContain("workload_identity_provider: ${{ vars.GCP_WIF_PROVIDER }}");
    expect(text).toContain("if: github.ref == 'refs/heads/main' &&");
    expect(text).toMatch(/uses: google-github-actions\/auth@[0-9a-f]{40} # v/);
  });
});
