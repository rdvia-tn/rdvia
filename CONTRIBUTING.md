# Contributing

How the Rdvia team works. Code rules (stack, conventions, privacy, commands) are in [`CLAUDE.md`](CLAUDE.md) and [`README.md`](README.md). New on the team: start with [README → Team setup](README.md#team-setup).

## The board

All work is an issue on the org project **Rdvia — Pilot readiness**. Cards move left to right:

```
Backlog → This week → In progress → In review → QA / UAT → Done
                          ↘ Blocked (waiting on Meta, Flouci, legal, money or a person)
```

| Status      | Meaning                                                       | Who moves it                 |
| ----------- | ------------------------------------------------------------- | ---------------------------- |
| Backlog     | Not planned for this week                                     | anyone                       |
| This week   | Planned for the current iteration (Monday to Sunday)          | lead, at the Monday planning |
| In progress | You are working on it. Keep this column short.                | the owner                    |
| In review   | PR open and linked to the issue                               | the owner                    |
| QA / UAT    | Merged and deployed to staging (or testable on emulator)      | the owner                    |
| Done        | **Someone other than the owner** checked it (one exception)   | the person who checked it    |
| Blocked     | Waiting on something outside the team. Say what in a comment. | the owner                    |

Closing an issue moves it to Done automatically. Close it only after the check in the UI, or under the [exception for the lead's infra issues](#definition-of-done).

## Issues

- **One owner per issue**: the assignee. Others can help, but one person is responsible.
- Use a template:
  - **Bug**: where (dashboard, mobile, WhatsApp, voice), environment, language, steps, expected, actual, screenshot.
  - **Task**: goal, done when, checklist.
  - **UAT script**: Given/When/Then scenarios, pass/fail per language.
- Labels: one `area:*`, one `type:*`, one `priority:*`. `priority:P0` means it blocks the pilot.
- **Never put client data in an issue, PR, commit or screenshot**: no phone numbers, names or message text (Organic Law 2004-63). Use ids and blur screenshots.
- Never put secrets or keys in an issue. They go to the lead directly, then into Secret Manager or GitHub Secrets.

## Branches and pull requests

- Branch: `type/short-name`, e.g. `feat/client-data-page`, `fix/agenda-rtl`, `chore/ci-dependabot-preview`.
- Commits: [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `chore:`, `test:`, `ci:`, `docs:`, `refactor:`), one logical change each.
- Every PR links its issue with `Closes #<number>` and fills the PR template. If the lead will check the issue under the [exception](#definition-of-done), write `Refs #<number>` instead: `Closes` would close it at merge, before the proof exists. For UI changes, add screenshots in each language the change touches.
- CI must be green: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm format:check`.
- Code owners (`.github/CODEOWNERS`) review changes to their folders.

## Definition of done

An issue is **Done** only when:

1. its PR is merged,
2. the "Done when" items in the issue are true, and
3. **someone other than the owner** has checked it in the UI (emulator or staging), in en, fr and ar where it has UI text.

**Exception to point 3: the lead's infra issues.** The lead can check their own issue when it has the `area:infra` label and changes nothing that users see (dashboard, mobile app, landing page, messages to clients). The reason: other members may not have the Google Cloud or GitHub access the check needs. Changes to the access rules (`infra/firestore.rules`, `infra/storage.rules`) are never covered: they keep businesses apart, and any member can test them on the emulator. Before closing the issue, the lead comments on it with proof for each "Done when" item: a link to the workflow run, or a screenshot. The repository is public, so the proof shows no email address, account or billing id, secret or client data.
