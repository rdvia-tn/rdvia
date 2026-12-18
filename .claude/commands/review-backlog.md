---
description: Review every open non-draft PR of rdvia-tn/rdvia one after another (review-only, never pushes), post a comment on each, and summarise them in backlog.md sorted by risk.
---

Review the open PR backlog of `rdvia-tn/rdvia`. This is **review-only**: never fix, commit or push, whoever the author is.

## 1. Preconditions

- `gh api user -q .login` must succeed. If `gh` is missing or unauthenticated, say so and stop.
- `git status --porcelain --untracked-files=no` must be empty; remember `START=$(git branch --show-current)`.

## 2. List PRs

```bash
gh pr list --state open --draft=false --json number,author,title,baseRefName
```

Claude Code on the web refuses this GraphQL call; then use REST (page until a page has fewer than 100 items):

```bash
gh api "repos/rdvia-tn/rdvia/pulls?state=open&per_page=100&page=1" \
  -q '[.[] | select(.draft | not) | {number, author: .user.login, title, baseRefName: .base.ref}]'
```

No PRs: say so and stop.

## 3. Review each PR, sequentially

For each PR, in ascending number order, one at a time (never several PRs in parallel; the reviewer agents run in parallel inside each PR):

- Follow `.claude/commands/review-pr.md` for `<number> --review-only`: check out, detect frontend, run the reviewers in parallel, write `review.md`, post the comment. Skip step 5 entirely.
- Record from that `review.md`: number, author, title, base, blocker/major/minor counts, recommendation, and whether checks failed or did not run.
- If one PR fails (checkout conflict, empty diff, agent error), record `error: <reason>` for it and continue with the next. A PR stopped by the untrusted PR gate (step 0 of `review-pr.md`) is recorded as `skipped: <reason>`, never checked out.
- Return to `START` between PRs so each checkout starts clean.

## 4. Write `backlog.md` (repo root, never committed)

Sort by risk: blockers desc, then majors desc, then minors desc, then PR number. Skipped and errors last.

```markdown
## PR backlog review (<date>)

| PR   | author  | title   | base     | blocker / major / minor | recommendation  |
| ---- | ------- | ------- | -------- | ----------------------- | --------------- |
| #<n> | <login> | <title> | `<base>` | 2 / 1 / 4               | Request changes |
```

Add a line under the table for PRs whose checks did not run, with the reason.

## 5. Report

Print the table in chat. Never stage or commit `review.md` or `backlog.md`. End on `START`.
