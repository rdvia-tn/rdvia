#!/usr/bin/env node
// Minimal stand-in for `gh api` used by setup.test.mjs. Keeps GitHub state in the JSON file named by FAKE_GH_STATE
// and answers only the calls setup.mjs makes. Each call is appended to state.calls so tests can assert on writes.
import { readFileSync, writeFileSync } from "node:fs";

const statePath = process.env.FAKE_GH_STATE;
const state = JSON.parse(readFileSync(statePath, "utf8"));
const args = process.argv.slice(2);
const input = args.includes("--input") ? readFileSync(0, "utf8") : "";
const body = input ? JSON.parse(input) : undefined;
const save = () => writeFileSync(statePath, JSON.stringify(state));
const reply = (value) => {
  save();
  if (value !== undefined) process.stdout.write(JSON.stringify(value));
  process.exit(0);
};
const fail = (msg) => {
  save();
  process.stderr.write(`${msg}\n`);
  process.exit(1);
};

if (args[0] !== "api") fail(`unsupported: ${args.join(" ")}`);

// ─── GraphQL ───
if (args[1] === "graphql") {
  const { query, variables: v } = body;
  state.calls.push({ kind: "graphql", op: query.match(/(mutation|query)[^{]*\{\s*(\w+)/)?.[2], variables: v });
  const p = state.project;
  const isMutation = query.trim().startsWith("mutation");
  if (!isMutation && query.includes("organization(login")) {
    reply({ data: { organization: { id: "ORG", projectsV2: { nodes: p ? [p.meta] : [] } } } });
  }
  if (query.includes("createProjectV2(")) {
    state.project = {
      meta: { id: "PVT_1", number: 1, title: v.title, url: "https://github.com/orgs/x/projects/1", closed: false },
      repos: [state.repoName],
      fields: [
        { id: "F_title", name: "Title", dataType: "TITLE" },
        {
          id: "F_status",
          name: "Status",
          dataType: "SINGLE_SELECT",
          options: ["Todo", "In Progress", "Done"].map((n, i) => ({ id: `s${i}`, name: n })),
        },
        { id: "F_milestone", name: "Milestone", dataType: "MILESTONE" },
      ],
      views: [{ name: "View 1" }],
      items: [],
    };
    reply({ data: { createProjectV2: { projectV2: state.project.meta } } });
  }
  if (query.includes("updateProjectV2(")) reply({ data: { updateProjectV2: { projectV2: { id: p.meta.id } } } });
  if (query.includes("repositories(first")) {
    reply({ data: { node: { repositories: { nodes: p.repos.map((r) => ({ nameWithOwner: r })) } } } });
  }
  if (query.includes("linkProjectV2ToRepository")) {
    p.repos.push(state.repoName);
    reply({ data: { linkProjectV2ToRepository: { repository: { id: "R" } } } });
  }
  if (query.includes("createProjectV2Field")) {
    const id = `F_${p.fields.length}`;
    const opts = (v.opts ?? []).map((o, i) => ({ id: `${id}_o${i}`, name: o.name }));
    p.fields.push({
      id,
      name: v.name,
      dataType: query.includes("ITERATION") ? "ITERATION" : "SINGLE_SELECT",
      options: opts,
      cfg: v.cfg,
    });
    reply({ data: { createProjectV2Field: { projectV2Field: { id } } } });
  }
  if (query.includes("updateProjectV2Field(")) {
    const f = p.fields.find((x) => x.id === v.f);
    f.options = v.opts.map((o, i) => ({ id: o.id ?? `${f.id}_n${i}`, name: o.name }));
    reply({ data: { updateProjectV2Field: { projectV2Field: { id: f.id } } } });
  }
  if (query.includes("fields(first")) {
    reply({
      data: {
        node: {
          fields: {
            nodes: p.fields.map(({ id, name, dataType, options }) => ({
              id,
              name,
              dataType,
              ...(options ? { options } : {}),
            })),
          },
        },
      },
    });
  }
  if (query.includes("views(first")) reply({ data: { node: { views: { nodes: p.views } } } });
  if (query.includes("projectItems(first")) {
    const items = p ? p.items.filter((i) => i.contentId === v.id) : [];
    reply({
      data: {
        node: {
          projectItems: {
            nodes: items.map((i) => ({
              id: i.id,
              project: { id: p.meta.id },
              fieldValues: {
                nodes: Object.entries(i.values).map(([name, value]) => ({ name: value, field: { name } })),
              },
            })),
          },
        },
      },
    });
  }
  if (query.includes("addProjectV2ItemById")) {
    const item = { id: `I_${p.items.length}`, contentId: v.c, values: {} };
    p.items.push(item);
    reply({ data: { addProjectV2ItemById: { item: { id: item.id } } } });
  }
  if (query.includes("updateProjectV2ItemFieldValue")) {
    const item = p.items.find((i) => i.id === v.i);
    const field = p.fields.find((f) => f.id === v.f);
    item.values[field.name] = field.options.find((o) => o.id === v.o).name;
    reply({ data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: item.id } } } });
  }
  fail(`fake gh: unhandled GraphQL ${query.slice(0, 80)}`);
}

// ─── REST ───
const method = args[args.indexOf("-X") + 1];
const [path, qs = ""] = args[args.indexOf("-X") + 2].split("?");
const page = Number(new URLSearchParams(qs).get("page") ?? 1);
const paged = (list) => reply(page === 1 ? list : []);
state.calls.push({ kind: "rest", method, path, body });
const repo = `repos/${state.repoName}`;

if (method === "GET" && path === repo) reply({ node_id: "R_1" });
if (path === `${repo}/labels`) {
  if (method === "GET") paged(state.labels.map((name) => ({ name })));
  state.labels.push(body.name);
  reply(body);
}
if (path === `${repo}/milestones`) {
  if (method === "GET") paged(state.milestones);
  const m = {
    number: state.milestones.length + 1,
    title: body.title,
    html_url: `https://github.com/m/${state.milestones.length + 1}`,
  };
  state.milestones.push(m);
  reply(m);
}
if (path.startsWith(`${repo}/assignees/`)) {
  if (state.assignable.includes(path.split("/").pop())) reply();
  fail("gh: Not Found (HTTP 404)");
}
if (path === `${repo}/issues`) {
  if (method === "GET") paged(state.issues);
  const n = state.issues.length + 100;
  const issue = {
    number: n,
    node_id: `I_${n}`,
    html_url: `https://github.com/i/${n}`,
    title: body.title,
    body: body.body,
    labels: body.labels,
    milestone: body.milestone,
    assignees: body.assignees.map((login) => ({ login })),
  };
  state.issues.push(issue);
  reply(issue);
}
const assign = path.match(/issues\/(\d+)\/assignees$/);
if (assign && method === "POST") {
  const issue = state.issues.find((i) => i.number === Number(assign[1]));
  issue.assignees = body.assignees.map((login) => ({ login }));
  reply(issue);
}
if (path.endsWith("/fields") && path.startsWith("orgs/")) {
  paged(state.project.fields.map((f, i) => ({ id: i + 1, name: f.name })));
}
if (path.endsWith("/views") && method === "POST") {
  state.project.views.push({ name: body.name, rest: body });
  reply(body);
}
fail(`fake gh: unhandled ${method} ${path}`);
