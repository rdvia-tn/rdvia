#!/usr/bin/env node
// Sets up the Rdvia GitHub project from tasks.yaml: labels, milestones, the org project (fields, views),
// issues and their project fields. Re-runnable: labels/milestones/fields/views are matched by name, issues by
// exact title. It never edits an issue it did not create (marker `<!-- rdvia-task:<id> -->` in the body).
//
// Auth: uses your `gh` login (scopes: repo, project, read:org). Nothing here reads or stores a token.
//
//   node scripts/github-project/setup.mjs --validate        offline checks of tasks.yaml
//   node scripts/github-project/setup.mjs --dry-run         read GitHub, print what would change, write nothing
//   node scripts/github-project/setup.mjs [--only issues,project] [--report report.md]
//
// API references:
//   Projects GraphQL: https://docs.github.com/en/graphql/reference/projects
//   Project views REST: https://docs.github.com/en/rest/projects/views
//   Project fields REST: https://docs.github.com/en/rest/projects/fields
//   Issues/labels/milestones REST: https://docs.github.com/en/rest/issues

import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import YAML from "yaml";

const HERE = dirname(fileURLToPath(import.meta.url));
const STEPS = ["labels", "milestones", "project", "views", "issues"];
const THIS_WEEK_MILESTONES = new Set(["M1", "M3"]);
// Pause between issue creations (GitHub's secondary rate limit on content creation). Tests set it to 0.
const CREATE_PAUSE_MS = Number(process.env.GITHUB_PROJECT_PAUSE_MS ?? 1_000);
export const MARKER = (id) => `<!-- rdvia-task:${id} -->`;

// ───────────────────────────── config ─────────────────────────────

export async function loadConfig(path = join(HERE, "tasks.yaml")) {
  return YAML.parse(await readFile(path, "utf8"));
}

/** Project Status for an issue: explicit `status`, else Blocked / This week / Backlog by rule. */
export function statusFor(issue) {
  if (issue.status) return issue.status;
  if (issue.blocked) return "Blocked";
  if (issue.priority === "P0" && THIS_WEEK_MILESTONES.has(issue.milestone) && issue.type !== "external") {
    return "This week";
  }
  return "Backlog";
}

/** Resolves an issue entry against the config: labels, milestone title, role, assignee, project values. */
export function resolveIssue(cfg, issue) {
  const area = cfg.areas[issue.area];
  const milestone = cfg.milestones.find((m) => m.key === issue.milestone);
  const role = area.role;
  return {
    ...issue,
    labels: [area.label, `type:${issue.type}`, `priority:${issue.priority}`],
    milestoneTitle: milestone.title,
    role,
    assignee: cfg.team[role] || null,
    fields: { Status: statusFor(issue), Priority: issue.priority, Area: area.option, Size: issue.size },
  };
}

export function renderBody(issue) {
  const list = (items, prefix = "- ") => items.map((i) => `${prefix}${i}`).join("\n");
  const parts = [`**Goal**\n\n${issue.goal}`, `**Done when**\n\n${list(issue.doneWhen)}`];
  parts.push(`**Checklist**\n\n${list(issue.checklist, "- [ ] ")}`);
  if (issue.openQuestions?.length) parts.push(`**Open questions**\n\n${list(issue.openQuestions)}`);
  if (issue.refs?.length) parts.push(`**Refs**\n\n${list(issue.refs)}`);
  parts.push(
    `---\nOwner role: \`${issue.role}\` · Created from \`scripts/github-project/tasks.yaml\`. ` +
      `Close it only when it meets the definition of done in CONTRIBUTING.md.\n\n${MARKER(issue.id)}`,
  );
  return parts.join("\n\n");
}

/** Offline checks. Returns a list of error strings (empty = valid). */
export function validate(cfg) {
  const errors = [];
  const labelNames = new Set(cfg.labels.map((l) => l.name));
  const milestoneKeys = new Set(cfg.milestones.map((m) => m.key));
  const statusNames = new Set(cfg.project.status.map((o) => o.name));
  const options = Object.fromEntries(
    cfg.project.singleSelectFields.map((f) => [f.name, new Set(f.options.map((o) => o.name))]),
  );
  for (const [key, area] of Object.entries(cfg.areas)) {
    if (!labelNames.has(area.label)) errors.push(`area ${key}: label ${area.label} not in labels`);
    if (!options.Area?.has(area.option)) errors.push(`area ${key}: option ${area.option} not in the Area field`);
    if (!(area.role in cfg.team)) errors.push(`area ${key}: role ${area.role} not in team`);
  }
  const ids = new Set();
  const titles = new Set();
  for (const issue of cfg.issues) {
    const where = `issue ${issue.id ?? "?"}`;
    if (!issue.id) errors.push(`${where}: missing id`);
    if (ids.has(issue.id)) errors.push(`${where}: duplicate id`);
    ids.add(issue.id);
    if (!issue.title) errors.push(`${where}: missing title`);
    if (titles.has(issue.title)) errors.push(`${where}: duplicate title "${issue.title}"`);
    titles.add(issue.title);
    if (!cfg.areas[issue.area]) errors.push(`${where}: unknown area ${issue.area}`);
    if (!labelNames.has(`type:${issue.type}`)) errors.push(`${where}: unknown type ${issue.type}`);
    if (!labelNames.has(`priority:${issue.priority}`)) errors.push(`${where}: unknown priority ${issue.priority}`);
    if (!options.Priority?.has(issue.priority)) errors.push(`${where}: priority not in the Priority field`);
    if (!milestoneKeys.has(issue.milestone)) errors.push(`${where}: unknown milestone ${issue.milestone}`);
    if (!options.Size?.has(issue.size)) errors.push(`${where}: unknown size ${issue.size}`);
    if (issue.status && !statusNames.has(issue.status)) errors.push(`${where}: unknown status ${issue.status}`);
    if (!statusNames.has(statusFor(issue))) errors.push(`${where}: computed status not in Status options`);
    for (const key of ["goal", "doneWhen", "checklist"]) {
      if (!issue[key] || (Array.isArray(issue[key]) && issue[key].length === 0))
        errors.push(`${where}: missing ${key}`);
    }
  }
  for (const view of cfg.project.views) {
    if (!["table", "board", "roadmap"].includes(view.layout)) errors.push(`view ${view.name}: bad layout`);
  }
  return errors;
}

export function summarize(issues) {
  const count = (key) =>
    issues.reduce((acc, i) => ({ ...acc, [i[key] ?? "(unassigned)"]: (acc[i[key] ?? "(unassigned)"] ?? 0) + 1 }), {});
  return {
    total: issues.length,
    byMilestone: count("milestone"),
    byArea: count("area"),
    byAssignee: count("assignee"),
    byStatus: issues.reduce((acc, i) => ({ ...acc, [i.fields.Status]: (acc[i.fields.Status] ?? 0) + 1 }), {}),
  };
}

// ───────────────────────────── gh wrappers ─────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function runGh(args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn("gh", args, { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(out);
      else reject(Object.assign(new Error(`gh ${args.slice(0, 4).join(" ")}: ${(err || out).trim()}`), { out, err }));
    });
    child.stdin.end(input ?? "");
  });
}

/** gh with retry/backoff on rate limits (primary and secondary) and transient 5xx. */
async function gh(args, input) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await runGh(args, input);
    } catch (e) {
      const retryable = /rate limit|HTTP 429|HTTP 502|HTTP 503|HTTP 504|abuse/i.test(e.message);
      if (!retryable || attempt >= 4) throw e;
      const wait = 2 ** attempt * 15_000;
      console.warn(`  rate limited or transient error, retrying in ${wait / 1000}s`);
      await sleep(wait);
    }
  }
}

async function rest(method, path, body) {
  const args = ["api", "-X", method, path, "-H", "Accept: application/vnd.github+json"];
  if (body !== undefined) args.push("--input", "-");
  const out = await gh(args, body === undefined ? undefined : JSON.stringify(body));
  return out.trim() ? JSON.parse(out) : null;
}

async function restAll(path) {
  const all = [];
  for (let page = 1; ; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const batch = await rest("GET", `${path}${sep}per_page=100&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

async function graphql(query, variables = {}) {
  const out = await gh(["api", "graphql", "--input", "-"], JSON.stringify({ query, variables }));
  const json = JSON.parse(out);
  if (json.errors?.length) throw new Error(`GraphQL: ${json.errors.map((e) => e.message).join("; ")}`);
  return json.data;
}

// ───────────────────────────── run ─────────────────────────────

class Run {
  constructor(cfg, { dryRun, only }) {
    this.cfg = cfg;
    this.dryRun = dryRun;
    this.only = only;
    [this.owner, this.repo] = cfg.repo.split("/");
    this.log = [];
    this.manual = [];
    this.skipped = [];
    this.notAssignable = [];
    this.milestones = new Map(); // title → {number, html_url}
    this.project = null; // {id, number, url, createdNow}
    this.fields = new Map(); // name → {id, dataType, options: Map(name → id)}
  }

  step(name) {
    return this.only.includes(name);
  }

  note(action, what) {
    const line = `${this.dryRun && action !== "skip" ? `would ${action}` : action}: ${what}`;
    this.log.push(line);
    console.log(`  ${line}`);
  }

  async write(fn) {
    if (this.dryRun) return null;
    return fn();
  }

  async labels() {
    console.log("Labels");
    const existing = new Set((await restAll(`repos/${this.cfg.repo}/labels`)).map((l) => l.name.toLowerCase()));
    for (const label of this.cfg.labels) {
      if (existing.has(label.name.toLowerCase())) {
        this.note("skip", `label ${label.name} (exists)`);
        continue;
      }
      this.note("create", `label ${label.name}`);
      await this.write(() => rest("POST", `repos/${this.cfg.repo}/labels`, label));
    }
  }

  async loadMilestones() {
    for (const m of await restAll(`repos/${this.cfg.repo}/milestones?state=all`)) {
      this.milestones.set(m.title, { number: m.number, url: m.html_url });
    }
  }

  async milestonesStep() {
    console.log("Milestones");
    for (const m of this.cfg.milestones) {
      if (this.milestones.has(m.title)) {
        this.note("skip", `milestone ${m.title} (exists)`);
        continue;
      }
      this.note("create", `milestone ${m.title}`);
      const created = await this.write(() =>
        rest("POST", `repos/${this.cfg.repo}/milestones`, { title: m.title, description: m.description }),
      );
      if (created) this.milestones.set(m.title, { number: created.number, url: created.html_url });
    }
  }

  async checkTeam() {
    for (const [role, user] of Object.entries(this.cfg.team)) {
      if (!user) continue;
      try {
        await rest("GET", `repos/${this.cfg.repo}/assignees/${user}`); // 204 = assignable
      } catch {
        this.notAssignable.push({ role, user });
        this.cfg.team[role] = "";
        console.warn(`  ${user} (${role}) can't be assigned in ${this.cfg.repo}: their issues stay unassigned`);
      }
    }
  }

  async findProject() {
    const data = await graphql(
      `
        query ($org: String!, $title: String!) {
          organization(login: $org) {
            id
            projectsV2(first: 100, query: $title) {
              nodes {
                id
                number
                title
                url
                closed
              }
            }
          }
        }
      `,
      { org: this.owner, title: this.cfg.project.title },
    );
    this.orgId = data.organization.id;
    const match = data.organization.projectsV2.nodes.find((p) => p.title === this.cfg.project.title && !p.closed);
    if (match) this.project = { ...match, createdNow: false };
  }

  async projectStep() {
    console.log("Project");
    const repoNode = await rest("GET", `repos/${this.cfg.repo}`);
    if (this.project) {
      this.note("skip", `project "${this.project.title}" (exists: ${this.project.url})`);
    } else {
      this.note("create", `org project "${this.cfg.project.title}" linked to ${this.cfg.repo}`);
      if (this.dryRun) {
        this.note("update", `field Status options → ${this.cfg.project.status.map((o) => o.name).join(", ")}`);
        for (const f of this.cfg.project.singleSelectFields) {
          this.note("create", `field ${f.name} (${f.options.map((o) => o.name).join(", ")})`);
        }
        const it = this.cfg.project.iteration;
        this.note("create", `field ${it.name} (${it.count} × ${it.duration} days from ${it.startDate})`);
        return;
      }
      const data = await graphql(
        `
          mutation ($owner: ID!, $title: String!, $repo: ID!) {
            createProjectV2(input: { ownerId: $owner, title: $title, repositoryId: $repo }) {
              projectV2 {
                id
                number
                title
                url
              }
            }
          }
        `,
        { owner: this.orgId, title: this.cfg.project.title, repo: repoNode.node_id },
      );
      this.project = { ...data.createProjectV2.projectV2, createdNow: true };
      await graphql(
        `
          mutation ($id: ID!, $desc: String!) {
            updateProjectV2(input: { projectId: $id, shortDescription: $desc }) {
              projectV2 {
                id
              }
            }
          }
        `,
        { id: this.project.id, desc: this.cfg.project.shortDescription },
      );
    }

    // Link to the repository (idempotent check first).
    const linked = await graphql(
      `
        query ($id: ID!) {
          node(id: $id) {
            ... on ProjectV2 {
              repositories(first: 50) {
                nodes {
                  nameWithOwner
                }
              }
            }
          }
        }
      `,
      { id: this.project.id },
    );
    if (linked.node.repositories.nodes.some((r) => r.nameWithOwner.toLowerCase() === this.cfg.repo.toLowerCase())) {
      this.note("skip", `link to ${this.cfg.repo} (linked)`);
    } else {
      this.note("create", `link project → ${this.cfg.repo}`);
      await this.write(() =>
        graphql(
          `
            mutation ($p: ID!, $r: ID!) {
              linkProjectV2ToRepository(input: { projectId: $p, repositoryId: $r }) {
                repository {
                  id
                }
              }
            }
          `,
          { p: this.project.id, r: repoNode.node_id },
        ),
      );
    }

    await this.loadFields();
    await this.ensureSingleSelect("Status", this.cfg.project.status, { builtIn: true });
    for (const f of this.cfg.project.singleSelectFields) await this.ensureSingleSelect(f.name, f.options);
    await this.ensureIteration();
  }

  async loadFields() {
    this.fields.clear();
    if (!this.project) return;
    const data = await graphql(
      `
        query ($id: ID!) {
          node(id: $id) {
            ... on ProjectV2 {
              fields(first: 50) {
                nodes {
                  ... on ProjectV2FieldCommon {
                    id
                    name
                    dataType
                  }
                  ... on ProjectV2SingleSelectField {
                    options {
                      id
                      name
                    }
                  }
                }
              }
            }
          }
        }
      `,
      { id: this.project.id },
    );
    for (const f of data.node.fields.nodes) {
      this.fields.set(f.name, {
        id: f.id,
        dataType: f.dataType,
        options: new Map((f.options ?? []).map((o) => [o.name, o.id])),
      });
    }
  }

  /**
   * Makes sure every wanted option exists. Options are matched case-insensitively (keeping their id, renamed to the
   * wanted spelling). Extra options are kept, except on a project created in this run (GitHub's defaults go).
   */
  async ensureSingleSelect(name, wanted, { builtIn = false } = {}) {
    const field = this.fields.get(name);
    if (!field) {
      if (builtIn) {
        this.manual.push(`Project field "${name}" not found: add it in Project → Settings → Fields.`);
        return;
      }
      this.note("create", `field ${name} (${wanted.map((o) => o.name).join(", ")})`);
      await this.write(() =>
        graphql(
          `
            mutation ($p: ID!, $name: String!, $opts: [ProjectV2SingleSelectFieldOptionInput!]) {
              createProjectV2Field(
                input: { projectId: $p, dataType: SINGLE_SELECT, name: $name, singleSelectOptions: $opts }
              ) {
                projectV2Field {
                  ... on ProjectV2FieldCommon {
                    id
                  }
                }
              }
            }
          `,
          {
            p: this.project.id,
            name,
            opts: wanted.map(({ name: n, color, description }) => ({ name: n, color, description })),
          },
        ),
      );
      return;
    }
    const existing = [...field.options.entries()].map(([n, id]) => ({ name: n, id }));
    const byLower = new Map(existing.map((o) => [o.name.toLowerCase(), o]));
    const exactAll = wanted.every((w) => field.options.has(w.name));
    const extras = existing.filter((o) => !wanted.some((w) => w.name.toLowerCase() === o.name.toLowerCase()));
    if (exactAll && (extras.length === 0 || !this.project.createdNow)) {
      this.note("skip", `field ${name} (options present)`);
      return;
    }
    const opts = wanted.map((w) => ({
      ...(byLower.get(w.name.toLowerCase()) ? { id: byLower.get(w.name.toLowerCase()).id } : {}),
      name: w.name,
      color: w.color,
      description: w.description,
    }));
    if (!this.project.createdNow) {
      for (const o of extras) opts.push({ id: o.id, name: o.name, color: "GRAY", description: "" });
    }
    this.note("update", `field ${name} options → ${opts.map((o) => o.name).join(", ")}`);
    if (this.dryRun) return;
    try {
      await graphql(
        `
          mutation ($f: ID!, $opts: [ProjectV2SingleSelectFieldOptionInput!]) {
            updateProjectV2Field(input: { fieldId: $f, singleSelectOptions: $opts }) {
              projectV2Field {
                ... on ProjectV2FieldCommon {
                  id
                }
              }
            }
          }
        `,
        { f: field.id, opts },
      );
    } catch (e) {
      this.manual.push(
        `Field "${name}": the API refused the option update (${e.message}). Set the options by hand: ` +
          `Project → ⋯ → Settings → ${name} → options ${wanted.map((w) => w.name).join(", ")}.`,
      );
    }
  }

  async ensureIteration() {
    const it = this.cfg.project.iteration;
    if (this.fields.has(it.name)) {
      this.note("skip", `field ${it.name} (exists)`);
      return;
    }
    const start = new Date(`${it.startDate}T00:00:00Z`);
    const iterations = Array.from({ length: it.count }, (_, i) => ({
      title: `Iteration ${i + 1}`,
      startDate: new Date(start.getTime() + i * it.duration * 86_400_000).toISOString().slice(0, 10),
      duration: it.duration,
    }));
    this.note("create", `field ${it.name} (${it.count} × ${it.duration} days from ${it.startDate})`);
    if (this.dryRun) return;
    try {
      await graphql(
        `
          mutation ($p: ID!, $name: String!, $cfg: ProjectV2IterationFieldConfigurationInput!) {
            createProjectV2Field(
              input: { projectId: $p, dataType: ITERATION, name: $name, iterationConfiguration: $cfg }
            ) {
              projectV2Field {
                ... on ProjectV2FieldCommon {
                  id
                }
              }
            }
          }
        `,
        { p: this.project.id, name: it.name, cfg: { startDate: it.startDate, duration: it.duration, iterations } },
      );
    } catch (e) {
      this.manual.push(
        `Iteration field not created (${e.message}). Project → ⋯ → Settings → "+ New field" → Iteration, ` +
          `name "${it.name}", duration ${it.duration} days, starts ${it.startDate}.`,
      );
    }
  }

  async viewsStep() {
    console.log("Views");
    if (!this.project) {
      for (const v of this.cfg.project.views) this.note("create", `view ${v.name} (${v.layout})`);
      return;
    }
    const data = await graphql(
      `
        query ($id: ID!) {
          node(id: $id) {
            ... on ProjectV2 {
              views(first: 50) {
                nodes {
                  name
                }
              }
            }
          }
        }
      `,
      { id: this.project.id },
    );
    const existing = new Set(data.node.views.nodes.map((v) => v.name));
    let restFields = null;
    for (const v of this.cfg.project.views) {
      if (existing.has(v.name)) {
        this.note("skip", `view ${v.name} (exists)`);
        continue;
      }
      this.note(
        "create",
        `view ${v.name} (${v.layout}${v.groupBy ? `, grouped by ${v.groupBy}` : ""}${v.verticalGroupBy ? `, columns ${v.verticalGroupBy}` : ""})`,
      );
      if (this.dryRun) continue;
      restFields ??= await restAll(`orgs/${this.owner}/projectsV2/${this.project.number}/fields`).catch(() => []);
      const idOf = (name) => restFields.find((f) => f.name === name)?.id;
      const body = { name: v.name, layout: v.layout };
      if (v.filter) body.filter = v.filter;
      if (v.groupBy && idOf(v.groupBy)) body.group_by = [idOf(v.groupBy)];
      if (v.verticalGroupBy && idOf(v.verticalGroupBy)) body.vertical_group_by = [idOf(v.verticalGroupBy)];
      const path = `orgs/${this.owner}/projectsV2/${this.project.number}/views`;
      try {
        await rest("POST", path, body);
        if ((v.groupBy && !body.group_by) || (v.verticalGroupBy && !body.vertical_group_by)) {
          this.manual.push(
            `View "${v.name}": set grouping by ${v.groupBy ?? v.verticalGroupBy} by hand (field id not found).`,
          );
        }
      } catch (e) {
        const plain = { ...body };
        delete plain.group_by;
        delete plain.vertical_group_by;
        try {
          await rest("POST", path, plain);
          this.manual.push(
            `View "${v.name}": created without grouping (${e.message}). Group it by ${v.groupBy ?? v.verticalGroupBy} in the view menu.`,
          );
        } catch (e2) {
          this.manual.push(
            `View "${v.name}" not created (${e2.message}). Create it by hand: + New view → ${v.layout}.`,
          );
        }
      }
    }
  }

  async issuesStep(resolved) {
    console.log("Issues");
    const all = (await restAll(`repos/${this.cfg.repo}/issues?state=all`)).filter((i) => !i.pull_request);
    const byTitle = new Map(all.map((i) => [i.title, i]));
    this.results = [];
    for (const issue of resolved) {
      const found = byTitle.get(issue.title);
      if (found && !found.body?.includes(MARKER(issue.id))) {
        this.note("skip", `#${found.number} "${issue.title}" (same title, not created by this script: left alone)`);
        this.skipped.push(
          `#${found.number} "${issue.title}": an issue with this title exists and was not created by the script`,
        );
        continue;
      }
      if (found) {
        this.note("skip", `#${found.number} "${issue.title}" (exists)`);
        if (issue.assignee && found.assignees.length === 0) {
          this.note("update", `#${found.number} assignee → ${issue.assignee}`);
          await this.write(() =>
            rest("POST", `repos/${this.cfg.repo}/issues/${found.number}/assignees`, { assignees: [issue.assignee] }),
          );
        }
        this.results.push({ ...issue, number: found.number, nodeId: found.node_id, url: found.html_url });
        continue;
      }
      const milestone = this.milestones.get(issue.milestoneTitle);
      this.note(
        "create",
        `"${issue.title}" [${issue.labels.join(", ")}] ${issue.milestone} → ${issue.assignee ?? "unassigned"}`,
      );
      if (this.dryRun) {
        this.results.push({ ...issue });
        continue;
      }
      const created = await rest("POST", `repos/${this.cfg.repo}/issues`, {
        title: issue.title,
        body: renderBody(issue),
        labels: issue.labels,
        milestone: milestone?.number,
        assignees: issue.assignee ? [issue.assignee] : [],
      });
      this.results.push({ ...issue, number: created.number, nodeId: created.node_id, url: created.html_url });
      await sleep(CREATE_PAUSE_MS);
    }
  }

  async itemsStep() {
    console.log("Project items");
    if (!this.project) {
      if (this.dryRun) {
        for (const r of this.results ?? [])
          this.note("create", `project item for "${r.title}" (${JSON.stringify(r.fields)})`);
      } else {
        this.skipped.push("Project items: project not found. Run with the `project` step first.");
      }
      return;
    }
    await this.loadFields();
    for (const r of this.results ?? []) {
      if (!r.nodeId) {
        this.note("create", `project item for "${r.title}" (${JSON.stringify(r.fields)})`);
        continue;
      }
      const data = await graphql(
        `
          query ($id: ID!) {
            node(id: $id) {
              ... on Issue {
                projectItems(first: 20) {
                  nodes {
                    id
                    project {
                      id
                    }
                    fieldValues(first: 30) {
                      nodes {
                        ... on ProjectV2ItemFieldSingleSelectValue {
                          name
                          field {
                            ... on ProjectV2FieldCommon {
                              name
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        `,
        { id: r.nodeId },
      );
      let item = data.node.projectItems.nodes.find((n) => n.project.id === this.project.id);
      if (!item) {
        this.note("create", `project item #${r.number}`);
        if (this.dryRun) continue;
        const added = await graphql(
          `
            mutation ($p: ID!, $c: ID!) {
              addProjectV2ItemById(input: { projectId: $p, contentId: $c }) {
                item {
                  id
                }
              }
            }
          `,
          { p: this.project.id, c: r.nodeId },
        );
        item = { id: added.addProjectV2ItemById.item.id, fieldValues: { nodes: [] } };
      }
      const set = new Set(item.fieldValues.nodes.filter((v) => v.field).map((v) => v.field.name));
      for (const [fieldName, value] of Object.entries(r.fields)) {
        if (set.has(fieldName)) continue; // never overwrite what someone set on the board
        const field = this.fields.get(fieldName);
        const optionId = field?.options.get(value);
        if (!optionId) {
          this.skipped.push(`#${r.number}: ${fieldName} = ${value} not set (option missing on the project)`);
          continue;
        }
        this.note("update", `#${r.number} ${fieldName} = ${value}`);
        await this.write(() =>
          graphql(
            `
              mutation ($p: ID!, $i: ID!, $f: ID!, $o: String!) {
                updateProjectV2ItemFieldValue(
                  input: { projectId: $p, itemId: $i, fieldId: $f, value: { singleSelectOptionId: $o } }
                ) {
                  projectV2Item {
                    id
                  }
                }
              }
            `,
            { p: this.project.id, i: item.id, f: field.id, o: optionId },
          ),
        );
      }
    }
  }

  report(resolved) {
    const s = summarize(resolved);
    const table = (obj) =>
      Object.entries(obj)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `| ${k} | ${v} |`)
        .join("\n");
    const unassigned = resolved.filter((i) => !i.assignee);
    const issueRef = (i) => {
      const r = this.results?.find((x) => x.id === i.id);
      return r?.number ? `[#${r.number}](${r.url})` : "(new)";
    };
    const lines = [
      `# GitHub project setup report${this.dryRun ? " (dry run: nothing was written)" : ""}`,
      "",
      `- Project: ${this.project?.url ?? `"${this.cfg.project.title}" (to be created)`}`,
      ...this.cfg.milestones.map((m) => `- ${m.title}: ${this.milestones.get(m.title)?.url ?? "(to be created)"}`),
      "",
      "## Issues per milestone",
      "",
      "| Milestone | Issues |",
      "| --- | --- |",
      table(s.byMilestone),
      "",
      "## Issues per assignee",
      "",
      "| Assignee | Issues |",
      "| --- | --- |",
      table(s.byAssignee),
      "",
      "## Status on the board",
      "",
      "| Status | Issues |",
      "| --- | --- |",
      table(s.byStatus),
      "",
      "## Unassigned (role has no username yet)",
      "",
      ...(unassigned.length ? unassigned.map((i) => `- ${issueRef(i)} ${i.title}: role \`${i.role}\``) : ["- none"]),
      ...(this.notAssignable.length
        ? [
            "",
            "Not assignable in the repo (not a member or no access):",
            ...this.notAssignable.map((n) => `- ${n.user} (${n.role})`),
          ]
        : []),
      "",
      "## Skipped",
      "",
      ...(this.skipped.length ? this.skipped.map((x) => `- ${x}`) : ["- none"]),
      "",
      "## Manual steps (GitHub UI)",
      "",
      ...manualSteps(this.cfg.team, this.manual),
      "",
    ];
    return lines.join("\n");
  }
}

/**
 * The report's numbered manual steps. The `team:` step is listed only while a role has no username
 * (empty in tasks.yaml, or blanked by `checkTeam` because the user can't be assigned).
 */
export function manualSteps(team, extra = []) {
  const emptyRoles = Object.entries(team)
    .filter(([, user]) => !user)
    .map(([role]) => role);
  const steps = [
    [
      "Built-in workflows (no API to create or enable them): open the project → `⋯` (top right) → **Workflows**.",
      '   - Check "Item closed" and "Pull request merged" set Status to **Done** (on by default).',
      "   - **Auto-add to project** → Edit → repository `rdvia`, filter `is:issue is:open` → **Save and turn on workflow** (GitHub Free: 1 auto-add workflow; it does not add existing items, this script did).",
      '   - Optional: "Item reopened" → Status **In progress**.',
    ].join("\n"),
    'Delete or rename the default "View 1" (view tab → ⌄ → Delete view).',
    ...(emptyRoles.length
      ? [
          `Fill \`team:\` in \`scripts/github-project/tasks.yaml\` (no username yet: ${emptyRoles.join(", ")}), replace the lead fallbacks in \`.github/CODEOWNERS\`, then re-run this script to assign.`,
        ]
      : []),
    ...extra,
  ];
  return steps.map((step, i) => `${i + 1}. ${step}`);
}

/**
 * Parses CLI flags. A bare `--` is dropped: `pnpm github-project -- --dry-run` passes it through to the script
 * (pnpm 10), and parseArgs would otherwise treat every flag after it as a positional argument.
 */
export function parseCli(argv) {
  const { values } = parseArgs({
    args: argv.filter((a) => a !== "--"),
    options: {
      "dry-run": { type: "boolean", default: false },
      validate: { type: "boolean", default: false },
      only: { type: "string" },
      report: { type: "string" },
      config: { type: "string" },
    },
  });
  return values;
}

async function main() {
  const values = parseCli(process.argv.slice(2));
  const cfg = await loadConfig(values.config);
  const errors = validate(cfg);
  if (errors.length) {
    console.error(`tasks.yaml is invalid:\n${errors.map((e) => `  - ${e}`).join("\n")}`);
    process.exit(1);
  }
  const resolvedOffline = cfg.issues.map((i) => resolveIssue(cfg, i));
  if (values.validate) {
    const s = summarize(resolvedOffline);
    console.log(`tasks.yaml OK: ${cfg.labels.length} labels, ${cfg.milestones.length} milestones, ${s.total} issues`);
    console.log(
      JSON.stringify(
        { byMilestone: s.byMilestone, byArea: s.byArea, byAssignee: s.byAssignee, byStatus: s.byStatus },
        null,
        2,
      ),
    );
    return;
  }
  const only = values.only ? values.only.split(",").map((s) => s.trim()) : STEPS;
  const unknown = only.filter((s) => !STEPS.includes(s));
  if (unknown.length) throw new Error(`--only: unknown step(s) ${unknown.join(", ")} (use ${STEPS.join(", ")})`);

  const run = new Run(cfg, { dryRun: values["dry-run"], only });
  console.log(`${run.dryRun ? "DRY RUN: " : ""}${cfg.repo} / project "${cfg.project.title}"`);
  await run.checkTeam();
  const resolved = cfg.issues.map((i) => resolveIssue(cfg, i)); // after checkTeam dropped non-assignable users
  await run.loadMilestones();
  if (run.step("labels")) await run.labels();
  if (run.step("milestones")) await run.milestonesStep();
  if (run.step("project") || run.step("views") || run.step("issues")) await run.findProject();
  if (run.step("project")) await run.projectStep();
  else await run.loadFields();
  if (run.step("views")) await run.viewsStep();
  if (run.step("issues")) {
    await run.issuesStep(resolved);
    await run.itemsStep();
  }
  const report = run.report(resolved);
  console.log(`\n${report}`);
  if (values.report) await writeFile(values.report, report);
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
