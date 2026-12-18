#!/usr/bin/env bash
# PreToolUse hook (Bash) of the reviewer agents (.claude/agents/*-reviewer.md frontmatter): they are read-only, so
# refuse commands that change git state, GitHub or files. Fetching, installing dependencies and running checks stay
# allowed (test-reviewer runs them). A guard against mistakes and injected instructions, not a sandbox: deliberate
# dodges (quoting a command name, variables, interpreters) are out of scope. Tests: reviewer-readonly.test.mjs.
set -euo pipefail

# Exit 2 blocks the call: anything unexpected fails closed.
fail() {
  echo "reviewer-readonly: $1" >&2
  exit 2
}
deny() {
  jq -n --arg r "Reviewer agents are read-only ($1). Report the change as a finding instead; if this was a read-only command, use the Read or Grep tool." '{
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: $r }
  }'
  exit 0
}

command -v jq >/dev/null || fail "jq is required"
input=$(cat)
cmd=$(jq -r '.tool_input.command // empty' <<<"$input" 2>/dev/null) || fail "unreadable hook input"
[[ -z "$cmd" ]] && exit 0
cmd=${cmd//$'\\\n'/ } # line continuations

# What is matched: the command without its quoted strings, so search patterns ("git push", 'rm -f') don't count.
# Shell strings run as commands (bash -c, sh -c, eval) are matched whole.
if grep -Eq '\b(ba|z|da)?sh[[:space:]]+-[a-z]*c\b|\beval\b' <<<"$cmd"; then
  scan=$cmd
else
  # Redirect targets are unquoted first (> "review.md" is still a write), then the other quoted strings dropped.
  scan=$(sed -E "s/(>[|]?[[:space:]]*)\"([^\"]*)\"/\1\2/g; s/(>[|]?[[:space:]]*)'([^']*)'/\1\2/g" <<<"$cmd" |
    sed -E "s/'[^']*'//g; s/\"([^\"\\\\]|\\\\.)*\"//g")
fi
has() { grep -Eq "$1" <<<"$scan"; }

# ---------- git ----------
g='\bgit([[:space:]]+(-C|-c|--git-dir|--work-tree|--namespace)([[:space:]]+|=)[^[:space:]]+|[[:space:]]+-[A-Za-z]\b|[[:space:]]+--[a-z-]+(=[^[:space:]]+)?)*[[:space:]]+'
end='([[:space:]]|$|[;&|)"'"'"'])'
has "${g}(commit|push|pull|add|rm|mv|reset|checkout|switch|restore|rebase|merge|cherry-pick|revert|clean|apply|am|update-ref|update-index|symbolic-ref|gc|prune|notes|replace|filter-branch|filter-repo|send-pack|submodule|init|clone)${end}" &&
  deny "git write"
if has "${g}stash${end}" && ! has "${g}stash[[:space:]]+(list|show)${end}"; then deny "git stash"; fi
has "${g}worktree[[:space:]]+(add|remove|move|prune|lock|unlock|repair)${end}" && deny "git worktree change"
if has "${g}config${end}" && ! has "${g}config[^;&|]*[[:space:]](--get|--get-all|--get-regexp|--list|-l)${end}"; then
  deny "git config change"
fi
has "${g}tag[[:space:]]+(-[a-zA-Z]*[dasfmF]|--(delete|annotate|sign|force|message|file)|[^-[:space:];&|<>])" && deny "git tag change"
has "${g}branch[[:space:]]+(-[a-zA-Z]*[dDmMcCfu]|--(delete|move|copy|force|set-upstream|set-upstream-to|unset-upstream|edit-description)|[^-[:space:];&|<>0-9])" &&
  deny "git branch change"
has "${g}remote[[:space:]]+(add|remove|rm|rename|set-url|set-head|set-branches|prune|update)${end}" && deny "git remote change"
# fetch into a local ref (anything but refs/remotes/) overwrites a branch.
while read -r refspec; do
  [[ -z "$refspec" || "$refspec" == *://* ]] && continue
  dst=${refspec#*:}
  [[ -n "$dst" && "$dst" != refs/remotes/* ]] && deny "git fetch into a local branch"
done < <(grep -E "${g}fetch${end}" <<<"$scan" | grep -oE '[[:space:]][+]?[^[:space:]:-][^[:space:]:]*:[^[:space:]]+' | tr -d ' ' || true)

# ---------- GitHub ----------
# Allowlist: reviewers only read PRs, runs and the REST API. Anything else (gh pr update-branch, gh repo deploy-key,
# gh ssh-key, gh extension install, gh auth token ...) is refused.
o='([[:space:]]+(-R|--repo)([[:space:]]+|=)[^[:space:]]+)*'
read_gh='^(pr (view|diff|checks|list|status)|issue (view|list|status)|(run|workflow|release) (view|list)|repo view|search .*|api.*|auth status|(--)?version|(--)?help)$'
while read -r sub; do
  [[ -z "$sub" ]] && continue
  grep -Eq "$read_gh" <<<"$sub" || deny "gh $sub"
done < <(grep -oE "\bgh${o}([[:space:]]+[a-z-]+){1,2}" <<<"$scan" | sed -E "s/^gh${o}[[:space:]]+//; s/[[:space:]]+/ /g" || true)
has "\bgh${o}[[:space:]]+auth[[:space:]]+status\b[^;&|]*[[:space:]](-[a-z]*t|--show-token)\b" && deny "gh token output"
# gh api: GET only, no request fields. Matched on the whole command: quoted values (--method='DELETE') matter here.
if grep -Eiq "\bgh${o}[[:space:]]+api\b[^;&|]*[[:space:]](-X|--method)([[:space:]]*|=)['\"]?(POST|PATCH|PUT|DELETE)" <<<"$cmd" ||
  grep -Eq "\bgh${o}[[:space:]]+api\b[^;&|]*[[:space:]](-[fF]|--field|--raw-field|--input)" <<<"$cmd"; then
  deny "GitHub API write"
fi

# ---------- files ----------
has '(^|[;&|[:space:](`])((/usr)?/s?bin/)?(rm|rmdir|mv|cp|tee|truncate|ln|chmod|chown|touch|mkdir|dd|shred|unlink)([[:space:]]|$)' &&
  deny "file change"
# install and patch are also subcommands (pnpm install, git patch): only as the command itself.
has '(^|[;&|(`])[[:space:]]*((/usr)?/s?bin/)?(install|patch)([[:space:]]|$)' && deny "file change"
has '\b(sed|perl)\b[^;&|]*[[:space:]](-[a-zA-Z]*i|--in-place)' && deny "in-place edit"
has '\bfind\b[^;&|]*[[:space:]]-(delete|fprint|fprintf|fls)\b' && deny "find writes"
has '[[:space:]](--write|--fix)\b' && deny "formatter write"
if has '\bruff[[:space:]]+format\b' && ! has '\bruff[[:space:]]+format\b[^;&|]*--(check|diff)\b'; then deny "formatter write"; fi
p='([[:space:]]+(--filter|-F|-C|--dir)([[:space:]]+|=)[^[:space:]]+|[[:space:]]+-[A-Za-z]\b|[[:space:]]+--[a-z-]+(=[^[:space:]]+)?)*'
has "\bpnpm${p}[[:space:]]+(run[[:space:]]+)?format([[:space:]]|$)" && deny "formatter write"
has "\b(pnpm|npm|yarn)${p}[[:space:]]+(add|remove|rm|uninstall|update|up|upgrade|link|unlink|publish|dlx|patch|patch-commit)([[:space:]]|$)" &&
  deny "dependency change"
has "\b(pnpm|npm|yarn)${p}[[:space:]]+(install|i)[[:space:]]+[^-[:space:];&|]" && deny "dependency change"
# Output redirection (>, >>, &>, 2>) to anything but /dev/null, the standard streams or /tmp.
while read -r target; do
  [[ -z "$target" ]] && continue
  case "$target" in
    /dev/null | /dev/stdout | /dev/stderr | /dev/fd/* | /tmp/* | '$TMPDIR'*) ;;
    *) deny "redirection to $target" ;;
  esac
done < <(grep -oE '(^|[^<0-9>=-])(&|[0-9])?>{1,2}[|]?[[:space:]]*[^[:space:]&;|<>()]+' <<<"$scan" | sed -E 's/^.*>[|]?[[:space:]]*//' || true)

exit 0
