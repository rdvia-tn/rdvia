import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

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

// Production gets its own project before the first pilot business (ADR-0025): add it here with its site, CSP and file.
it("knows staging, the only real project for now", () => {
  expect(projects).toEqual(["rdvia-b824f"]);
  expect(firebaserc.projects.staging).toBe("rdvia-b824f");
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

// Without landing-config.mjs a second project would write its waitlist sign-ups to the database of the first.
it("deploy.yml points the landing page at the project before it deploys", () => {
  const text = read(".github/workflows/deploy.yml");
  const order = ["node infra/scripts/assemble-site.mjs", "node infra/scripts/landing-config.mjs", "firebase deploy --only"];
  const positions = order.map((command) => text.search(new RegExp(`^ +${command}`, "m")));
  expect(positions).not.toContain(-1);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
});

/** Evaluate a job's `if`. These two only use ==, !=, && and ||, which mean the same in JavaScript for strings. */
function runs(workflow, job, { vars, inputs = {}, ref = "refs/heads/main" }) {
  const condition = parse(read(`.github/workflows/${workflow}`)).jobs[job].if;
  const unset = { get: (values, name) => values[name] ?? "" }; // an unset variable is an empty string
  const github = { ref, event: { inputs: new Proxy(inputs, unset) } };
  return Boolean(new Function("github", "vars", `return ${condition}`)(github, new Proxy(vars, unset)));
}

// Both can deploy the public site of rdvia-b824f. Two at once would race; none would leave it stale.
describe("the live site is deployed by one workflow", () => {
  const before = { FIREBASE_PROJECT_ID: "rdvia-b824f", GCP_WIF_PROVIDER: "projects/1/x" };
  const staging = { ...before, FUNCTIONS_STAGING_PROJECT_ID: "rdvia-b824f" };
  it.each([
    ["before the switch", before, { hosting: true, deploy: false }],
    ["once rdvia-b824f is staging", staging, { hosting: false, deploy: true }],
    ["once production exists too", { ...staging, FUNCTIONS_PROD_PROJECT_ID: "rdvia-prod" }, { hosting: false, deploy: true }],
  ])("%s", (_, vars, expected) => {
    expect({
      hosting: runs("firebase-hosting-merge.yml", "deploy", { vars }),
      deploy: runs("deploy.yml", "ci", { vars }),
    }).toEqual(expected);
  });

  it("never from another branch", () => {
    for (const vars of [before, staging]) {
      expect(runs("firebase-hosting-merge.yml", "deploy", { vars, ref: "refs/heads/x" })).toBe(false);
      expect(runs("deploy.yml", "ci", { vars, ref: "refs/heads/x" })).toBe(false);
    }
  });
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

  // `terraform test` cannot see whether something is imported. Without these, applying to rdvia-b824f fails with
  // "already exists".
  it("adopts the pool, the provider and the operator account of rdvia-b824f", () => {
    const adopt = read("infra/terraform/bootstrap/adopt.tf");
    const imports = [...adopt.matchAll(/to\s+= (\S+)\n\s+id\s+= "projects\/\$\{var\.project_id\}\/(\S+)"/g)].map((m) => [m[1], m[2]]);
    expect(Object.fromEntries(imports)).toEqual({
      "google_iam_workload_identity_pool.github": "locations/global/workloadIdentityPools/${each.key}",
      "google_iam_workload_identity_pool_provider.rdvia":
        "locations/global/workloadIdentityPools/github/providers/${each.key}",
      "google_service_account.github[each.key]":
        "serviceAccounts/operator-admin@${var.project_id}.iam.gserviceaccount.com",
    });
    expect(adopt.match(/for_each = var\.adopt_existing \? toset\(\["\w+"\]\) : toset\(\[\]\)/g)).toHaveLength(3);
    expect(read("infra/terraform/bootstrap/envs/staging.tfvars.example")).toMatch(/^adopt_existing = true$/m);
  });
});
