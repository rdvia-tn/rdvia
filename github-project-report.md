# GitHub project setup report

- Project: https://github.com/orgs/rdvia-tn/projects/1
- M1 — Staging live: https://github.com/rdvia-tn/rdvia/milestone/1
- M2 — Real accounts connected: https://github.com/rdvia-tn/rdvia/milestone/2
- M3 — Pilot ready: https://github.com/rdvia-tn/rdvia/milestone/3
- M4 — Billing & subscriptions: https://github.com/rdvia-tn/rdvia/milestone/4
- M5 — Admin console & self-service: https://github.com/rdvia-tn/rdvia/milestone/5
- M6 — Analytics & outbound calls: https://github.com/rdvia-tn/rdvia/milestone/6

## Issues per milestone

| Milestone | Issues |
| --------- | ------ |
| M1        | 5      |
| M2        | 6      |
| M3        | 21     |
| M4        | 1      |
| M5        | 2      |
| M6        | 4      |

## Issues per assignee

| Assignee            | Issues |
| ------------------- | ------ |
| (unassigned)        | 17     |
| blelanas            | 8      |
| mohamedalibenchiekh | 7      |
| wazzenaziz          | 7      |

## Status on the board

| Status    | Issues |
| --------- | ------ |
| Backlog   | 23     |
| Blocked   | 5      |
| This week | 11     |

## Unassigned (role has no username yet)

- [#39](https://github.com/rdvia-tn/rdvia/issues/39) UI test: full dashboard pass on emulator in en/fr/ar: role `frontend`
- [#40](https://github.com/rdvia-tn/rdvia/issues/40) Client data page: export + delete (owner-only): role `frontend`
- [#41](https://github.com/rdvia-tn/rdvia/issues/41) Playwright E2E smoke suite in CI against emulators: role `frontend`
- [#42](https://github.com/rdvia-tn/rdvia/issues/42) UI test: mobile app on a real Android phone against staging: role `frontend`
- [#43](https://github.com/rdvia-tn/rdvia/issues/43) Dashboard on staging Hosting + App Check site key: role `frontend`
- [#44](https://github.com/rdvia-tn/rdvia/issues/44) Owner analytics / business stats page: role `frontend`
- [#45](https://github.com/rdvia-tn/rdvia/issues/45) Write UAT test scripts for every feature: role `product`
- [#46](https://github.com/rdvia-tn/rdvia/issues/46) Bug triage (ongoing): role `product`
- [#47](https://github.com/rdvia-tn/rdvia/issues/47) Meta Business verification + WhatsApp Business Account + dedicated number: role `product`
- [#48](https://github.com/rdvia-tn/rdvia/issues/48) Flouci merchant account + sandbox keys: role `product`
- [#49](https://github.com/rdvia-tn/rdvia/issues/49) Privacy: processing register + INPDP declaration + cross-border transfers + consent text: role `product`
- [#50](https://github.com/rdvia-tn/rdvia/issues/50) Consent requirements for call recording: role `product`
- [#51](https://github.com/rdvia-tn/rdvia/issues/51) Reminder template copy fr/ar/en → Meta approval: role `product`
- [#52](https://github.com/rdvia-tn/rdvia/issues/52) Recruit 2–3 pilot businesses: role `product`
- [#53](https://github.com/rdvia-tn/rdvia/issues/53) Onboard first pilot business end to end: role `product`
- [#55](https://github.com/rdvia-tn/rdvia/issues/55) Epic: Admin console for the Rdvia team: role `frontend`
- [#56](https://github.com/rdvia-tn/rdvia/issues/56) Epic: Self-service sign-up + WhatsApp number connection: role `frontend`

## Skipped

- none

## Manual steps (GitHub UI)

1. Built-in workflows (no API to create or enable them): open the project → `⋯` (top right) → **Workflows**.
   - Check "Item closed" and "Pull request merged" set Status to **Done** (on by default).
   - **Auto-add to project** → Edit → repository `rdvia`, filter `is:issue is:open` → **Save and turn on workflow** (GitHub Free: 1 auto-add workflow; it does not add existing items, this script did).
   - Optional: "Item reopened" → Status **In progress**.
2. Delete or rename the default "View 1" (view tab → ⌄ → Delete view).
3. Fill `team:` in `scripts/github-project/tasks.yaml`, replace the lead fallbacks in `.github/CODEOWNERS`, then re-run this script to assign.
