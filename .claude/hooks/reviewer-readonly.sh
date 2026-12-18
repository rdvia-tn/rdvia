#!/usr/bin/env bash
# PreToolUse hook (Bash) of the reviewer agents (.claude/agents/*-reviewer.md frontmatter): they are read-only, so
# refuse commands that change git state, GitHub or files. Fetching, installing dependencies and running checks stay
# allowed (test-reviewer runs them). A guard against mistakes and injected instructions, not a sandbox.
set -euo pipefail

deny() {
  jq -n --arg r "Reviewer agents are read-only ($1). Report the change as a finding instead." '{
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: $r }
  }'
  exit 0
}

cmd=$(jq -r '.tool_input.command // empty')
[[ -z "$cmd" ]] && exit 0

# git subcommands that write (the subcommand is the first word after git and its global options).
git_opts='([[:space:]]+(-C|-c)[[:space:]]+[^[:space:]]+|[[:space:]]+--[a-z-]+(=[^[:space:]]+)?)*'
if grep -Eq "\bgit${git_opts}[[:space:]]+(commit|push|add|rm|mv|reset|checkout|switch|restore|rebase|merge|cherry-pick|revert|stash|clean|tag|worktree|apply|am|update-ref|config|gc|prune)\b" <<<"$cmd"; then
  deny "git write"
fi
if grep -Eq "\bgit${git_opts}[[:space:]]+branch[[:space:]]+(-[dDmMcCfu]\b|--(delete|move|copy|force|set-upstream)|[^-[:space:]])" <<<"$cmd"; then
  deny "git branch change"
fi

# GitHub writes: write subcommands (also after global -R/--repo), and gh api with a method other than GET or with
# fields (fields make it a POST).
gh_opts='([[:space:]]+(-R|--repo)([[:space:]]+|=)[^[:space:]]+)*'
if grep -Eq "\bgh${gh_opts}[[:space:]]+(pr|issue|release|repo|label|secret|variable|workflow|run|gist|cache|ruleset|project)[[:space:]]+(comment|review|merge|close|reopen|edit|create|delete|ready|lock|unlock|checkout|set|enable|disable|cancel|rerun|run|upload|fork|sync|archive|unarchive|rename|transfer|pin|unpin|develop)([[:space:]]|$)" <<<"$cmd"; then
  deny "GitHub write"
fi
if grep -Eiq "\bgh${gh_opts}[[:space:]]+api\b[^;&|]*[[:space:]](-X|--method)([[:space:]]*|=)['\"]?(POST|PATCH|PUT|DELETE)" <<<"$cmd" ||
  grep -Eq "\bgh${gh_opts}[[:space:]]+api\b[^;&|]*[[:space:]](-[fF]|--field|--raw-field|--input)" <<<"$cmd"; then
  deny "GitHub API write"
fi

# File changes.
if grep -Eq '(^|[;&|[:space:]])(rm|mv|cp|tee|truncate|ln|chmod|chown|touch)[[:space:]]' <<<"$cmd"; then
  deny "file change"
fi
if grep -Eq '\b(sed|perl)[[:space:]]+(-[a-zA-Z]*i|--in-place)' <<<"$cmd"; then
  deny "in-place edit"
fi
if grep -Eq '\b(pnpm|npm|yarn)[[:space:]]+(add|remove|rm|uninstall|update|up|upgrade|link|publish)\b' <<<"$cmd"; then
  deny "dependency change"
fi

exit 0
