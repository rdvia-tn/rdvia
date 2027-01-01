import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

// Runs the shell of the steps that stop a workflow, with good and bad values. Otherwise a mistake in one of them only
// shows in a real deploy.
let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rdvia-step-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function findStep(workflow, job, name) {
  const text = readFileSync(new URL(`../../.github/workflows/${workflow}`, import.meta.url), "utf8");
  const step = parse(text).jobs[job].steps.find((s) => s.name === name);
  if (!step) throw new Error(`${workflow} has no step "${name}"`);
  return step;
}

/**
 * Run one step as the runner does: `bash -e`, and with pipefail only when the step says `shell: bash`.
 * https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idstepsshell
 */
function runStep(step, env) {
  writeFileSync(join(dir, "step.sh"), step.run);
  const flags = step.shell === "bash" ? ["--noprofile", "--norc", "-eo", "pipefail"] : ["-e"];
  const run = spawnSync("bash", [...flags, "step.sh"], {
    cwd: dir,
    encoding: "utf8",
    env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: join(dir, "summary.md"), GITHUB_ENV: join(dir, "env"), ...env },
  });
  return { status: run.status, output: run.stdout + run.stderr };
}

describe("deploy.yml, the variables belong to this project", () => {
  const step = findStep("deploy.yml", "deploy", "Check that the variables belong to this project");
  const good = {
    PROJECT_ID: "rdvia-b824f",
    HOSTING_SITE: "rdvia-b824f",
    GCP_WIF_PROVIDER: "projects/123456789012/locations/global/workloadIdentityPools/github/providers/rdvia",
    VITE_FIREBASE_API_KEY: "fake-key",
    VITE_FIREBASE_AUTH_DOMAIN: "rdvia-b824f.firebaseapp.com",
    VITE_FIREBASE_PROJECT_ID: "rdvia-b824f",
    VITE_FIREBASE_APP_ID: "1:123456789012:web:abc",
  };

  it("passes when they do", () => {
    expect(runStep(step, good)).toEqual({ status: 0, output: "" });
  });

  it.each([
    ["VITE_FIREBASE_API_KEY", ""],
    ["VITE_FIREBASE_PROJECT_ID", "rdvia-prod"],
    ["VITE_FIREBASE_AUTH_DOMAIN", "rdvia-prod.firebaseapp.com"],
    ["VITE_FIREBASE_APP_ID", "1:999999999999:web:abc"],
    ["VITE_FIREBASE_APP_ID", ""],
    ["GCP_WIF_PROVIDER", "projects/999999999999/locations/global/workloadIdentityPools/github/providers/rdvia"],
  ])("stops when %s is %j", (name, value) => {
    const { status, output } = runStep(step, { ...good, [name]: value });
    expect(status).toBe(1);
    expect(output).toMatch(new RegExp(`^::error::.*${name}`));
  });

  it("only warns when the environment has no site", () => {
    const { status, output } = runStep(step, { PROJECT_ID: "rdvia-b824f", HOSTING_SITE: "" });
    expect(status).toBe(0);
    expect(output).toMatch(/^::warning::HOSTING_SITE/);
  });
});

describe("deploy.yml, the deploy identity", () => {
  const step = findStep("deploy.yml", "deploy", "Check the deploy identity");

  it.each([
    ["github-firebase-deploy@rdvia-b824f.iam.gserviceaccount.com", 0],
    ["github-firebase-deploy@rdvia-prod.iam.gserviceaccount.com", 1],
    ["", 1],
  ])("%j exits %i", (account, expected) => {
    expect(runStep(step, { PROJECT_ID: "rdvia-b824f", GCP_DEPLOY_SA: account }).status).toBe(expected);
  });
});

/** Put fake commands first on PATH. */
function fake(commands) {
  const bin = join(dir, "bin");
  mkdirSync(bin);
  for (const [name, script] of Object.entries(commands)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  return `${bin}:${process.env.PATH}`;
}

// deploy.yml is the only workflow that deploys the site once it is switched on: a lost target would leave it stale.
describe("deploy.yml, what it deploys", () => {
  const step = findStep("deploy.yml", "deploy", "Deploy");
  const backend = "functions,firestore:rules,firestore:indexes";

  it.each([
    ["the backend", {}, backend],
    ["the site with it", { HOSTING_SITE: "a-site" }, `${backend},hosting:landing`],
    ["the Storage rules with it", { DEPLOY_STORAGE_RULES: "true" }, `${backend},storage`],
  ])("%s", (_, env, only) => {
    const { status, output } = runStep(step, {
      PATH: fake({ pnpm: 'echo "pnpm $*"' }),
      PROJECT_ID: "rdvia-b824f",
      GITHUB_SHA: "0123456789abcdef",
      ...env,
    });
    expect(status).toBe(0);
    const firebase = "pnpm --filter @rdvia/infra exec firebase";
    expect(output.split("\n").filter((line) => line.startsWith("pnpm"))).toEqual([
      ...(env.HOSTING_SITE ? [`${firebase} target:apply hosting landing a-site --project rdvia-b824f`] : []),
      `${firebase} deploy --only ${only} --project rdvia-b824f --non-interactive`,
    ]);
  });
});

describe("deploy.yml, the smoke tests", () => {
  const step = findStep("deploy.yml", "deploy", "Smoke tests");

  // `node` and `sleep` are replaced: what matters is that the step reports the script's status and not that of `tee`.
  it.each([0, 1])("exits %i like smoke.mjs", (code) => {
    const PATH = fake({ node: `echo "checked $*"\nexit ${code}`, sleep: "" });
    const env = { PATH, PROJECT_ID: "rdvia-b824f", HOSTING_SITE: "rdvia-b824f" };
    const { status, output } = runStep(step, env);
    expect(status).toBe(code);
    expect(output).toContain("--project rdvia-b824f --dashboard https://rdvia-b824f.web.app/app/");
  });
});

describe("deploy.yml, the asset stamp", () => {
  const { run } = findStep(
    "deploy.yml",
    "deploy",
    "Put the app in the site at /app/, point the landing page at this project, stamp its asset versions",
  );

  it("changes when the same commit is deployed again", () => {
    mkdirSync(join(dir, "apps/landing"), { recursive: true });
    const files = ["index.html", "script.js", "firebase-client.js"].map((name) => join(dir, "apps/landing", name));
    const stamp = (attempt) => {
      for (const file of files) writeFileSync(file, "a.js?v=__VERSION__ b.js?v=__VERSION__\n");
      const env = { GITHUB_SHA: "0123456789abcdef", GITHUB_RUN_ID: "42", GITHUB_RUN_ATTEMPT: attempt };
      // Without the two scripts, which have their own tests.
      expect(runStep({ run: run.replace(/^node .*$/gm, "") }, env)).toEqual({ status: 0, output: "" });
      return files.map((file) => readFileSync(file, "utf8"));
    };
    expect(stamp("1")).toEqual(Array(3).fill("a.js?v=0123456-42-1 b.js?v=0123456-42-1\n"));
    expect(stamp("2")).toEqual(Array(3).fill("a.js?v=0123456-42-2 b.js?v=0123456-42-2\n"));
  });
});

// The step reads the event with jq, which the runners have. A machine without it skips these, CI never does.
const hasJq = Boolean(process.env.CI) || spawnSync("jq", ["--version"]).status === 0;
describe.skipIf(!hasJq)("platform-admin.yml, the inputs and the identity", () => {
  const step = findStep("platform-admin.yml", "platform-admin", "Check the inputs and the identity");
  const good = {
    PROJECT_ID: "rdvia-b824f",
    STAGING_PROJECT_ID: "rdvia-b824f",
    TARGET: "staging",
    OPERATOR_SA: "operator-admin@rdvia-b824f.iam.gserviceaccount.com",
    ACTION: "list",
  };
  const check = (env, email = "") => {
    writeFileSync(join(dir, "event.json"), JSON.stringify({ inputs: { email } }));
    writeFileSync(join(dir, "env"), "");
    const result = runStep(step, { ...good, ...env, GITHUB_EVENT_PATH: join(dir, "event.json") });
    return { ...result, exported: readFileSync(join(dir, "env"), "utf8") };
  };

  it("names the project it acts on", () => {
    expect(check({})).toMatchObject({ status: 0, output: "::notice::Target staging acts on the project rdvia-b824f\n" });
  });

  it("masks the email before anything else, then hands it over", () => {
    const { status, output, exported } = check({ ACTION: "grant" }, "ops@example.test");
    expect(status).toBe(0);
    expect(output.split("\n")[0]).toBe("::add-mask::ops@example.test");
    expect(exported).toBe("EMAIL=ops@example.test\n");
  });

  const production = { PROJECT_ID: "rdvia-prod", OPERATOR_SA: "operator-admin@rdvia-prod.iam.gserviceaccount.com" };
  it("lets only the production target act on production", () => {
    expect(check(production).status).toBe(1);
    expect(check({ ...production, TARGET: "production" }).status).toBe(0);
  });

  it.each([
    ["no project", { PROJECT_ID: "" }, ""],
    ["an account of another project", { OPERATOR_SA: production.OPERATOR_SA }, ""],
    ["list with an email", {}, "ops@example.test"],
    ["grant without an email", { ACTION: "grant" }, ""],
    ["an email that adds a variable", { ACTION: "grant" }, "ops@example.test\nPROJECT_ID=rdvia-prod"],
    ["an unknown action", { ACTION: "delete" }, ""],
  ])("stops on %s", (_, env, email) => {
    expect(check(env, email)).toMatchObject({ status: 1, exported: "" });
  });
});

describe("terraform.yml, the tfvars", () => {
  const step = findStep("terraform.yml", "terraform", "Write tfvars");
  const tfvars = (environment, project) =>
    [
      `environment = "${environment}"`,
      `project_id  = "${project}"`,
      'alert_emails = ["a@example.test", "b@example.test"]',
      'billing_account_id = "000000-AAAAAA-111111"',
    ].join("\n");
  const write = (TFVARS) => {
    mkdirSync(join(dir, "envs"));
    return runStep(step, { ENV_NAME: "staging", GCP_PROJECT_ID: "rdvia-b824f", TFVARS });
  };

  it("writes them, and masks each address and the billing account", () => {
    const content = tfvars("staging", "rdvia-b824f");
    expect(write(content)).toEqual({
      status: 0,
      output: "::add-mask::a@example.test\n::add-mask::b@example.test\n::add-mask::000000-AAAAAA-111111\n",
    });
    expect(readFileSync(join(dir, "envs/staging.tfvars"), "utf8")).toBe(`${content}\n`);
  });

  it.each([
    ["the secret is missing", ""],
    ["they are another project's", tfvars("staging", "rdvia-prod")],
    ["they are another environment's", tfvars("prod", "rdvia-b824f")],
  ])("stops when %s", (_, content) => {
    const { status, output } = write(content);
    expect(status).toBe(1);
    expect(output).toMatch(/^::error::.*TFVARS/m);
  });
});
