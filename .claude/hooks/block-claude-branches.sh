#!/usr/bin/env bash
# PreToolUse hook (Bash): refuse git commands that create or push a branch named claude/*.
# Branch names follow CLAUDE.md: feat/, fix/, chore/, test/, ci/, docs/, refactor/.
# Deleting a claude/* branch (git branch -d/-D, git push --delete, git push origin :claude/x) stays allowed.
set -euo pipefail

deny() {
  jq -n '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "This repo does not use branches named claude/*. Create and push a branch named per CLAUDE.md instead (feat/<topic>, fix/<topic>, chore/<topic>, docs/<topic>, ...), e.g. `git checkout -b chore/<topic> && git push -u origin chore/<topic>`."
    }
  }'
  exit 0
}

cmd=$(jq -r '.tool_input.command // empty')
[[ -z "$cmd" ]] && exit 0
grep -Eq '\bgit\b' <<<"$cmd" || exit 0

# Deletions are fine.
if grep -Eq '(--delete|[[:space:]]-[dD]([[:space:]]|$)|[[:space:]]:(refs/heads/)?claude/)' <<<"$cmd"; then
  exit 0
fi

# Creating, renaming or pushing a branch named claude/... explicitly.
if grep -Eq '\bgit\b[^;&|]*\b(checkout[[:space:]]+-[bB]|switch[[:space:]]+(-[cC]|--create|--force-create)|branch|push|worktree[[:space:]]+add)\b[^;&|]*claude/' <<<"$cmd"; then
  deny
fi

# A push with no branch named (`git push`, `git push -u origin`, `git push origin HEAD`)
# while the current branch is claude/... (cloud sessions start on one).
grep -Eq '\bgit[[:space:]]+push\b' <<<"$cmd" || exit 0
push_args=$(grep -Eo '\bgit[[:space:]]+push\b[^;&|]*' <<<"$cmd" | head -n1 | sed -E 's/^git[[:space:]]+push//')
current=$(git -C "${CLAUDE_PROJECT_DIR:-.}" branch --show-current 2>/dev/null || true)
if [[ "$current" == claude/* ]]; then
  # Positional args: remote, then refspecs. Options (-u, --force-with-lease, ...) are skipped.
  read -r -a args <<<"$push_args"
  positional=()
  for a in "${args[@]}"; do [[ "$a" == -* ]] || positional+=("$a"); done
  refspecs=("${positional[@]:1}")
  if ((${#refspecs[@]} == 0)); then deny; fi
  for r in "${refspecs[@]}"; do [[ "$r" == HEAD || "$r" == "@" ]] && deny; done
fi

exit 0
