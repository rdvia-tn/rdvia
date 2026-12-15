# GitHub project setup

Creates the Rdvia board from [`tasks.yaml`](tasks.yaml):

- 13 labels (`area:*`, `type:*`, `priority:*`) and 6 milestones (M1–M6) in `rdvia-tn/rdvia`.
- The org project **Rdvia — Pilot readiness**, linked to the repo, with:
  - fields Status, Priority, Area, Size and Iteration (1-week iterations from Monday 2026-12-14);
  - views "Board by Status", "My work", "By Area" and "Roadmap".
- One issue per entry in `tasks.yaml`, added to the project with its Status, Priority, Area and Size set.

Safe to re-run:

- Labels, milestones, fields and views are matched by name; issues by exact title.
- Only missing things are created.
- An issue whose title exists but was not created by this script (no `<!-- rdvia-task:<id> -->` marker) is left alone.
- Project field values already set on the board are never overwritten.

## Prerequisites

- Node 24 (`nvm use`), `pnpm install` (for the `yaml` package).
- [`gh`](https://cli.github.com/) logged in as someone who can create projects in `rdvia-tn` (org owners can by default). Add the scopes the script needs:

```bash
gh auth refresh -h github.com -s project,read:org
```

`repo` is part of the default `gh auth login`. The script calls `gh api` and never reads your token.

## Run

```bash
pnpm github-project --validate
```

```bash
pnpm github-project --dry-run
```

```bash
pnpm github-project --report github-project-report.md
```

- `--validate`: checks `tasks.yaml` offline (unique titles, known labels, milestones and sizes) and prints the counts.
- `--dry-run`: reads GitHub and prints every create, update and skip. Writes nothing.
- `--only labels,milestones,project,views,issues`: run some steps only. `issues` also adds the issues to the project.
- `--report <file>`: writes the final report (links, counts, unassigned issues, manual steps) to a file.

No `--` is needed before the flags (a stray one is ignored). Tests (offline, with a fake `gh`): `pnpm test:github-project`.

## Change the work

- Edit `tasks.yaml` and re-run.
- New issues are created.
- An existing issue is not updated when its entry changes: edit it on GitHub.
- Renaming a `title` creates a new issue, so close the old one by hand.

The Status on the board follows this rule (`statusFor` in `setup.mjs`):

1. `status:` on the entry, if set.
2. **Blocked** if the entry has `blocked: true` (waiting on an external account).
3. **This week** if it is P0, in M1 or M3, and not `type: external`.
4. **Backlog** otherwise.

## Assign the team

1. Put each person's GitHub username under `team:` in `tasks.yaml`. They must be able to be assigned in the repo (org member with access).
2. Replace the lead fallbacks in `.github/CODEOWNERS`.
3. Re-run. The script assigns the issues it created that still have no assignee.

## What the API can't do

- **Built-in workflows** can't be created or turned on through the API (GraphQL only has `deleteProjectV2Workflow`). Set them up in the project → `⋯` → **Workflows**; the report lists the steps.
- On GitHub Free, a project has **one** auto-add workflow. Auto-add doesn't pick up existing issues; this script adds those.
- If an API call is refused, the script records a manual step in the report instead of failing. For example: changing the options of the built-in Status field, or grouping a view.

References: [Projects GraphQL](https://docs.github.com/en/graphql/reference/projects), [project views REST](https://docs.github.com/en/rest/projects/views), [built-in automations](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-built-in-automations), [auto-add](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/adding-items-automatically).
