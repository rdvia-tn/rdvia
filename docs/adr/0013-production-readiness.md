---
status: accepted
date: 2026-12-07
decision-makers: [Rdvia tech lead]
---

# Production readiness: infrastructure as code, observability, backups and hardening

## Context and problem statement

Phases 1 to 5 built the product. Each feature is tested, but production also needs other things:

- seeing when it breaks;
- knowing whether it meets its SLOs (docs/architecture.md: WhatsApp webhook acknowledged in under 2 s at p95, 99% of reminders delivered);
- being able to restore data;
- a staging environment that every change passes through before production;
- defences against abuse of the public endpoints.

Phase 6 settles how to provision these, and what the first version of each is.

## Decision drivers

- Everything reviewable and reproducible: no click-only setup that the next environment forgets.
- Firebase keeps deploying what it owns (Functions, Hosting, rules, indexes). A second tool must not fight it.
- Small team, low volume: signals that point at a runbook, not dashboards nobody reads.
- Costs stay visible, and every cost is opt-in per environment.
- No long-lived keys where an alternative exists. Privacy (Law 2004-63): store the minimum and delete it on time.

## Considered options

**Provisioning**

- **Terraform, `hashicorp/google` provider, state in a GCS bucket per environment** (chosen, the team's choice). It covers everything Firebase does not: Firestore PITR, backups and TTL policies, log-based metrics, alert policies, SLOs, uptime checks, dashboards and budgets. `terraform test` with a mocked provider checks the module in CI without credentials.
- gcloud scripts: imperative and not idempotent, with no plan to review.
- Pulumi: same coverage, but adds a runtime and a hosted or self-managed state service.

**Signals**

- **Log-based metrics on the existing structured logs** (chosen). The functions already log one JSON line per outcome (`reminder sent`, `dead letter`, …) with `correlationId` and `businessId`. Counters on those lines need no new SDK or exporter. Cloud Run's own metrics (`run.googleapis.com/request_latencies`, `request_count`) give latency and 5xx. The [metric list](https://cloud.google.com/monitoring/api/metrics_gcp_p_z#gcp-run) documents both, with their `response_code_class` label.
- OpenTelemetry custom metrics: more precise, but more code and cost for the same questions at our volume.

**Restore**

- **Point-in-time recovery plus scheduled backups** (chosen). PITR keeps 7 days of versions, readable to the minute ([PITR](https://firebase.google.com/docs/firestore/pitr)). Daily and weekly backups keep up to 14 weeks and restore into a new database ([backups](https://firebase.google.com/docs/firestore/backups)). Both are billed ([pricing](https://cloud.google.com/firestore/pricing)), so each environment chooses.
- Scheduled exports to Cloud Storage: more moving parts (a function plus a bucket), and the result can only be imported.

**CI identity for Terraform**

- **Workload identity federation** (chosen). GitHub's OIDC token is exchanged for a short-lived token of a dedicated service account ([google-github-actions/auth](https://github.com/google-github-actions/auth)). No key to leak or rotate.
- A JSON key in a GitHub secret, the pattern of the existing Firebase deploys. Kept there for now; moving those deploys to WIF is a follow-up.

## Decision outcome

**Terraform module `infra/terraform`** (one root module, one state per environment, `-backend-config` at init, untracked tfvars). It contains:

- Firestore:
  - adopts the `(default)` database through an `import` block and turns on delete protection, plus PITR where enabled;
  - `deletion_policy = ABANDON`, `prevent_destroy`, and `ignore_changes` on the immutable fields, so it can never be replaced;
  - daily and weekly backup schedules;
  - TTL on `expireAt` for every retention collection, with single-field indexes off on that field.
- Seven log-based counters: dead letters by queue, reminders sent, reminders failed, payment amount mismatch, signature rejections, rate-limited commands, error logs by function.
- Alerts, each linking to `docs/runbooks/alerts.md`:
  - any dead letter;
  - error-log rate;
  - signature-rejection spike;
  - 5xx on public endpoints;
  - a payment mismatch (a log-match alert, on the first occurrence);
  - uptime of `/health` (and of the voice worker, when its host is set);
  - multi-window burn rate for both SLOs: fast at 14.4× over 1 h and slow at 6× over 6 h, from the Google SRE workbook ([burn-rate alerts](https://cloud.google.com/stackdriver/docs/solutions/slo-monitoring/alerting-on-budget-burn-rate)).
- SLOs on a custom service:
  - webhook latency, as a `distribution_cut` on the `whatsappwebhook` Cloud Run service (< 2000 ms, goal 95%, 28 days);
  - reminder delivery, as a `good_total_ratio` of sent to failed (goal 99%).
- One overview dashboard, email notification channels, and an optional monthly budget (budgets notify; they never cap spend).
- Not in the module: Functions, Hosting, rules, indexes and Storage rules. The Firebase CLI keeps deploying those.

**Pipeline**

- Every merge to main deploys to staging: functions, Firestore rules and indexes, Storage rules, and the dashboard on its own Hosting site. Smoke tests then run against staging.
- Production is a manual run from main, behind the `production` GitHub environment, with the same smoke tests.
- Terraform runs by hand (`Terraform` workflow): it always plans, and applies only on request.

**Hardening**

- A per-user, fixed-window rate limit on the `api` callable. Its counters are in a server-only `rateLimits` collection with a TTL. A stricter limit applies to `business.create`.
- Retention: `expireAt` on `auditLog` (12 months) and `deadLetters` (30 days).
- A Content-Security-Policy and security headers on the dashboard.
- Dependency audit in CI, and Dependabot for npm, uv and GitHub Actions.

**Recovery targets** (production): RPO 1 minute with PITR (24 hours from backups alone), RTO 4 hours. These are targets, not measured yet; the restore runbook has a drill to measure them.

### Consequences

- Good, because a new environment is two commands (`terraform apply`, then a deploy), reviewed as a plan.
- Good, because alerts come from the logs the code already writes. A renamed log line would silently break a metric, so the message strings are pinned by `terraform test` and by a functions test.
- Good, because Terraform cannot delete or replace the database, and backups and PITR cover both bad writes and lost data.
- Bad, because there are now two deploy tools. The line between them is "Firebase CLI for what `firebase.json` describes, Terraform for the rest".
- Bad, because PITR, backups and uptime checks cost money. Staging turns PITR and weekly backups off by default (amended by [ADR-0025](0025-staging-and-keyless-bootstrap.md): PITR stays on while the real waitlist is in staging).
- Bad, because log-based metrics count only what reaches the logs: a function that never starts logs nothing. The uptime check and Cloud Run's 5xx metric cover that.
- Neutral: the existing Firebase deploys still use JSON keys. Moving them to WIF is listed as a follow-up (done for the platform deploys in ADR-0014; the landing keeps its key).

## More information

- Runbooks: `docs/runbooks/` (restore, alerts). Privacy register: `docs/privacy/processing-register.md`.
- Setup steps (state bucket, WIF, IAM roles): `infra/terraform/README.md`.
- Provider docs: [registry.terraform.io/providers/hashicorp/google/8.12.0](https://registry.terraform.io/providers/hashicorp/google/8.12.0/docs).
