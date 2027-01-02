// node --test scripts/github-project/setup.test.mjs
// Offline: the GitHub API is replaced by test/fake-gh.mjs on PATH.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  loadConfig,
  manualSteps,
  MARKER,
  parseCli,
  renderBody,
  resolveIssue,
  statusFor,
  summarize,
  validate,
} from "./setup.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const run = promisify(execFile);

test("tasks.yaml is valid and has the planned shape", async () => {
  const cfg = await loadConfig();
  assert.deepEqual(validate(cfg), []);
  const s = summarize(cfg.issues.map((i) => resolveIssue(cfg, i)));
  assert.equal(s.total, 39);
  assert.deepEqual(s.byMilestone, { M1: 5, M2: 6, M3: 21, M4: 1, M5: 2, M6: 4 });
  assert.deepEqual(s.byStatus, { "This week": 11, Blocked: 5, Backlog: 23 });
});

test("parseCli accepts flags with or without a stray `--` (pnpm 10 passes it through)", () => {
  assert.equal(parseCli(["--dry-run"])["dry-run"], true);
  assert.equal(parseCli(["--", "--dry-run"])["dry-run"], true);
  assert.equal(parseCli(["--", "--report", "r.md"]).report, "r.md");
  assert.throws(() => parseCli(["--dry-run", "extra"]));
});

test("statusFor applies override, blocked, then the P0 M1/M3 rule", () => {
  assert.equal(statusFor({ priority: "P0", milestone: "M1", type: "chore" }), "This week");
  assert.equal(statusFor({ priority: "P0", milestone: "M3", type: "external" }), "Backlog");
  assert.equal(statusFor({ priority: "P0", milestone: "M2", type: "chore" }), "Backlog");
  assert.equal(statusFor({ priority: "P0", milestone: "M1", type: "chore", blocked: true }), "Blocked");
  assert.equal(statusFor({ priority: "P2", milestone: "M6", type: "chore", status: "This week" }), "This week");
});

test("renderBody has the sections, a checklist and the marker", async () => {
  const cfg = await loadConfig();
  const body = renderBody(
    resolveIssue(
      cfg,
      cfg.issues.find((i) => i.id === "epic-billing"),
    ),
  );
  for (const h of ["**Goal**", "**Done when**", "**Checklist**", "**Open questions**", "**Refs**"])
    assert.ok(body.includes(h), h);
  assert.match(body, /^- \[ \] /m);
  assert.match(body, /definition of done in CONTRIBUTING\.md/);
  assert.ok(body.endsWith(MARKER("epic-billing")));
});

test("manualSteps lists the team step only while a role has no username", () => {
  const full = manualSteps({ lead: "a", backend: "b" }, ["Extra step"]);
  assert.equal(full.length, 3);
  assert.ok(!full.some((l) => l.includes("Fill `team:`")));
  assert.match(full[2], /^3\. Extra step$/);

  const partial = manualSteps({ lead: "a", product: "" }, ["Extra step"]);
  assert.equal(partial.length, 4);
  assert.match(partial[2], /^3\. Fill `team:`.*no username yet: product/);
  assert.match(partial[3], /^4\. Extra step$/);
});

test("validate catches duplicate titles and unknown references", async () => {
  const cfg = await loadConfig();
  cfg.issues.push(
    { ...cfg.issues[0], id: "dup" },
    { ...cfg.issues[1], id: "bad", title: "x", milestone: "M9", size: "XL" },
  );
  const errors = validate(cfg).join("\n");
  assert.match(errors, /duplicate title/);
  assert.match(errors, /unknown milestone M9/);
  assert.match(errors, /unknown size XL/);
});

test("against a fake GitHub: creates everything once, a re-run changes nothing, foreign issues are left alone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gh-project-"));
  try {
    const statePath = join(dir, "state.json");
    const foreign = {
      number: 12,
      node_id: "I_12",
      html_url: "x",
      title: "Bug triage (ongoing)",
      body: "written by hand",
      assignees: [],
    };
    await writeFile(
      statePath,
      JSON.stringify({
        repoName: "rdvia-tn/rdvia",
        labels: ["bug", "area:infra"],
        milestones: [],
        assignable: ["mohamedalibenchiekh"],
        issues: [foreign],
        project: null,
        calls: [],
      }),
    );
    const ghPath = join(dir, "gh");
    await writeFile(ghPath, `#!/bin/sh\nexec "${process.execPath}" "${join(HERE, "test", "fake-gh.mjs")}" "$@"\n`);
    await chmod(ghPath, 0o755);
    const env = {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      FAKE_GH_STATE: statePath,
      GITHUB_PROJECT_PAUSE_MS: "0",
    };
    const setup = (...a) => run(process.execPath, [join(HERE, "setup.mjs"), ...a], { env, maxBuffer: 1 << 24 });
    const writes = (s) =>
      s.calls.filter((c) => (c.kind === "graphql" ? /^(create|update|link|add)/.test(c.op ?? "") : c.method !== "GET"));
    const state = async () => JSON.parse(await readFile(statePath, "utf8"));

    // Dry run writes nothing.
    await setup("--dry-run");
    assert.equal(writes(await state()).length, 0);

    await setup();
    let s = await state();
    assert.equal(s.labels.length, 2 + 12); // area:infra existed
    assert.equal(s.milestones.length, 6);
    assert.equal(s.issues.length, 1 + 38); // "Bug triage (ongoing)" exists by hand: skipped
    assert.equal(s.issues.find((i) => i.number === 12).body, "written by hand");
    const p = s.project;
    assert.deepEqual(
      p.fields.find((f) => f.name === "Status").options.map((o) => o.name),
      ["Backlog", "This week", "In progress", "In review", "QA / UAT", "Blocked", "Done"],
    );
    for (const name of ["Priority", "Area", "Size", "Iteration"])
      assert.ok(
        p.fields.some((f) => f.name === name),
        name,
      );
    const iteration = p.fields.find((f) => f.name === "Iteration").cfg;
    assert.equal(iteration.startDate, "2026-12-14");
    assert.equal(iteration.iterations[1].startDate, "2026-12-21");
    assert.deepEqual(
      p.views.map((v) => v.name),
      ["View 1", "Board by Status", "My work", "By Area", "Roadmap"],
    );
    assert.ok(p.views.find((v) => v.name === "By Area").rest.group_by?.length === 1);
    assert.equal(p.items.length, 38);
    const staging = s.issues.find((i) => i.title === "Create staging Firebase project + terraform apply");
    assert.deepEqual(staging.assignees, [{ login: "mohamedalibenchiekh" }]);
    assert.deepEqual(p.items.find((i) => i.contentId === staging.node_id).values, {
      Status: "This week",
      Priority: "P0",
      Area: "Infra",
      Size: "M",
    });
    const secrets = s.issues.find((i) => i.title === "Load runtime secrets into Secret Manager (staging)");
    assert.equal(p.items.find((i) => i.contentId === secrets.node_id).values.Status, "Blocked");

    // Someone moves a card; a re-run must not touch it, nor create anything.
    p.items.find((i) => i.contentId === staging.node_id).values.Status = "In progress";
    s.calls = [];
    await writeFile(statePath, JSON.stringify(s));
    await setup();
    s = await state();
    assert.deepEqual(writes(s), []);
    assert.equal(s.project.items.find((i) => i.contentId === staging.node_id).values.Status, "In progress");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
