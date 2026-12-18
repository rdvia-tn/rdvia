// node --test .claude/hooks/reviewer-readonly.test.mjs (root script: pnpm test:hooks)
// Table test of the reviewer agents' read-only guard: each command is piped to the hook as PreToolUse input.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HOOK = join(dirname(fileURLToPath(import.meta.url)), "reviewer-readonly.sh");

function run(input, env = process.env, bash = "bash") {
  return spawnSync(bash, [HOOK], { input, encoding: "utf8", env });
}

function decision(command) {
  const r = run(JSON.stringify({ tool_input: { command } }));
  assert.equal(r.status, 0, `exit ${r.status} for ${command}: ${r.stderr}`);
  return r.stdout.trim() === "" ? "allow" : JSON.parse(r.stdout).hookSpecificOutput.permissionDecision;
}

// Commands the reviewers need: git reads, searches, installs and checks, GitHub reads.
const ALLOW = [
  "git diff origin/main...HEAD -- apps/mobile/src/lib/push.ts",
  "cd /home/user/wt-pr-12 && git diff --stat origin/main...HEAD",
  "git -C ../wt-pr-12 log --oneline -5",
  "git --no-pager log --grep commit",
  "git -P log -1",
  "git fetch origin main --quiet",
  "git fetch origin +refs/heads/main:refs/remotes/origin/main",
  "git fetch https://github.com/rdvia-tn/rdvia main",
  "git rev-parse --verify origin/main",
  "git merge-base origin/main HEAD",
  "git merge-base --is-ancestor origin/main HEAD",
  "git branch --show-current",
  "git branch -r",
  "git branch -a | head",
  "git branch 2>/dev/null",
  "git branch --contains HEAD",
  "git status --porcelain",
  "git show HEAD:services/functions/src/authz.ts",
  "git ls-files | grep -E '\\.env'",
  "git stash list",
  "git worktree list",
  "git config --get remote.origin.url",
  "git config --list",
  "git tag",
  "git tag --list",
  "git tag --contains HEAD",
  "git remote -v",
  'git diff origin/main...HEAD | grep -n "git add"',
  'rg -n "git worktree remove" .claude/commands',
  "rg -n 'worktree remove|rm -f' .claude",
  'grep -n "git push" .claude/commands/review-pr.md',
  'rg -n "export function Button" apps/dashboard/src/components/ui.tsx 2>/dev/null',
  "ls apps 2>&1 | head",
  "PATH=/opt/node24/bin:$PATH pnpm install --frozen-lockfile --prefer-offline",
  "pnpm turbo run test --concurrency=1 --filter=\"...[origin/main]\" --filter='!@rdvia/functions'",
  "pnpm --filter @rdvia/functions exec vitest run --project unit",
  "pnpm format:check",
  "cd services/voice && uv sync --locked && uv run ruff format --check .",
  "cd infra/terraform && terraform init -backend=false && terraform test",
  'gh api "repos/rdvia-tn/rdvia/commits/abc/check-runs?per_page=100" -q ".check_runs[] | .name"',
  "gh api repos/o/r/pulls --paginate -q '.[].number'",
  "gh api user -q .login",
  "gh pr view 5",
  "gh -R rdvia-tn/rdvia pr view 1",
  "gh run view 123 --log",
  "gh workflow list",
  "gh pr diff 5 --name-only",
  "gh pr checks 5",
  "gh auth status",
  "gh search prs --repo rdvia-tn/rdvia review",
  "gh --version",
  'grep -rn "gh pr comment" .claude',
  'pnpm test > "/tmp/x.log"',
  "pnpm test &> /tmp/x.log",
  "find . -name '*.test.ts' -newer package.json",
  "jq -r '.a > 1' file.json",
  "node -e 'console.log(1)' > /dev/null",
  "pnpm test > /tmp/test.log 2>&1",
  "",
];

// Writes to git, GitHub or files.
const DENY = [
  "git commit -m x",
  "cd /x && git -C ../wt push origin HEAD:main",
  "git -c user.name=a commit -am x",
  "git --git-dir=.git commit -m x",
  "git --work-tree /x commit -m x",
  "git -P commit -m x",
  "/usr/bin/git push",
  "command git push",
  "env git push",
  "git pull",
  "git pull origin main",
  "git checkout main",
  "git checkout -- file.ts",
  "git reset --hard",
  "git stash",
  "git stash pop",
  "git worktree add ../x main",
  "git worktree remove ../x",
  "git config user.name x",
  "git tag v1",
  "git tag -d v1",
  "git branch -D pr-1",
  "git branch -Df pr-1",
  "git branch newbranch",
  "git remote set-url origin x",
  "git notes add -m x",
  "git symbolic-ref HEAD refs/heads/x",
  "git fetch origin +pull/1/head:main",
  "git fetch origin pull/1/head:review/pr-1",
  'bash -c "git push"',
  "gh pr comment 5 --body x",
  "gh -R rdvia-tn/rdvia pr merge 1",
  "gh --repo=rdvia-tn/rdvia pr comment 1 -b x",
  "gh workflow run deploy.yml",
  "gh workflow run platform-admin.yml -f action=grant",
  "gh run rerun 123",
  "gh gist create review.md",
  "gh repo sync",
  "gh release upload v1 f",
  "gh api repos/o/r/issues/1/comments -F body=@x",
  "gh api repos/o/r/issues/1/comments -Fbody=@x",
  "gh api -X DELETE repos/a/b/git/refs/heads/x",
  "gh api -XPOST repos/a/b/x",
  "gh api --method=POST repos/o/r/issues/1/comments",
  "gh api -X post repos/o/r/x",
  "gh api --method='DELETE' repos/o/r/x",
  "rm -rf node_modules",
  "/bin/rm -rf x",
  "git ls-files | xargs rm",
  "echo x | tee file",
  "echo hi > review.md",
  "printf x >> src/x.ts",
  "cat > src/x.ts <<EOF",
  "mkdir out",
  "touch a",
  "dd if=/dev/zero of=x",
  "find . -name '*.tmp' -delete",
  "sed -i s/a/b/ f.ts",
  "sed -E -i 's/a/b/' f.ts",
  "perl -pi -e s/a/b/ f.ts",
  "npx prettier --write .",
  "pnpm exec eslint --fix .",
  "pnpm format",
  "pnpm run format",
  "uv run ruff format .",
  "pnpm add lodash",
  "pnpm --filter @rdvia/shared add zod",
  "pnpm install lodash",
  "npm i left-pad",
  'echo x > "review.md"',
  "echo x > 'src/x.ts'",
  'printf x > "$OUT"',
  "echo x &> out.txt",
  "pnpm test &>> /home/user/rdvia/test.log",
  "gh pr update-branch 129",
  "gh repo deploy-key add k.pub --allow-write",
  "gh ssh-key add k.pub",
  "gh extension install owner/ext",
  "gh auth token",
  "gh auth status -t",
  "gh auth setup-git",
  "gh alias set x y",
  "gh label clone a/b",
  "gh -R rdvia-tn/rdvia pr revert 1",
  'bash -c "gh pr comment 1 -b x"',
];

test("allows the commands reviewers need", () => {
  for (const c of ALLOW) assert.equal(decision(c), "allow", c);
});

test("denies writes to git, GitHub and files", () => {
  for (const c of DENY) assert.equal(decision(c), "deny", c);
});

test("fails closed on unreadable input", () => {
  assert.equal(run("not json").status, 2);
});

test("fails closed without jq", () => {
  const r = run(JSON.stringify({ tool_input: { command: "git push" } }), { PATH: "/nonexistent" }, "/bin/bash");
  assert.equal(r.status, 2);
});
