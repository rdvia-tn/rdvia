---
status: accepted
date: 2026-12-06
decision-makers: [Rdvia tech lead]
---

# Record architecture decisions as MADR files

## Context and problem statement

Rdvia grows from a static page into a multi-tenant platform (dashboard, Cloud Functions, AI agent, payments, voice). Decisions on tooling, backend and provider boundaries need to be visible, reviewable in PRs and easy to revisit.

## Decision outcome

Chosen option: Architecture Decision Records in [MADR 4](https://adr.github.io/madr/) format, stored in `docs/adr/` as `NNNN-kebab-title.md`, starting from [`0000-template.md`](0000-template.md).

- One decision per file. An ADR is proposed in the PR that implements it and accepted when merged.
- Accepted ADRs are not rewritten: a later ADR supersedes them, and the old one gets `status: superseded by ADR-NNNN`.
- Every phase that makes a structural choice (new provider, data model change, new GCP service) adds an ADR.

### Consequences

- Good, because the reasoning travels with the code and is reviewed like code.
- Bad, because it costs a few minutes per decision; small, reversible choices stay in PR descriptions.
