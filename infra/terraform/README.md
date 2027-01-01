# infra/terraform

Production-readiness resources for one environment. The decisions behind them are in [ADR-0013](../../docs/adr/0013-production-readiness.md).

- Firestore protection and retention:
  - delete protection and point-in-time recovery;
  - daily and weekly backups;
  - TTL on `expireAt`.
- Monitoring:
  - log-based metrics and alerts;
  - two SLOs with burn-rate alerts;
  - uptime checks, an overview dashboard, email channels;
  - an optional budget.

Functions, Hosting, rules and indexes are **not** here: the Firebase CLI deploys them (`firebase.json`).

| File                          | What                                                                    |
| ----------------------------- | ----------------------------------------------------------------------- |
| `firestore.tf`                | adopts `(default)` (import), PITR, delete protection, backups, TTL      |
| `metrics.tf`                  | log-based counters on the functions' structured logs                    |
| `alerts.tf`                   | email channels, threshold alerts, payment-mismatch log alert, 5xx alert |
| `slo.tf`                      | custom service, webhook-latency and reminder-delivery SLOs, burn alerts |
| `uptime.tf`                   | `/health` checks (functions, optional voice worker) and their alerts    |
| `dashboard.tf`, `dashboards/` | overview dashboard                                                      |
| `budget.tf`                   | monthly budget (only with `billing_account_id`)                         |
| `tests/plan.tftest.hcl`       | `terraform test` with a mocked provider (CI)                            |
| `bootstrap/`                  | a separate module, applied by hand by the project owner (below)         |

## Check locally (no credentials)

Needs Terraform 1.17.3 (`versions.tf` pins it; CI installs it with a checksum through `.github/actions/setup-terraform`).

```bash
cd infra/terraform
terraform fmt -check -recursive
terraform init -backend=false
terraform validate
terraform test
```

`bootstrap/` is checked the same way, from its own folder. Both modules keep the same Terraform and provider versions.

## Bootstrap

What GitHub Actions needs before it can do anything in a project ([ADR-0025](../../docs/adr/0025-staging-and-keyless-bootstrap.md)): APIs, the workload identity pool and provider, one service account per workflow with its roles, the state bucket of this module and the voice image repository. It grants roles, so the project owner applies it by hand and no workflow does. Its state has its own bucket.

Each account trusts one workflow file in one GitHub environment: renaming a workflow means applying bootstrap again. Never use `_iam_binding` or `_iam_policy` resources there: they remove the grants Firebase makes.

## One-time setup per environment (manual, costs money)

Follow [docs/runbooks/staging-setup.md](../../docs/runbooks/staging-setup.md): sections 4 (bootstrap), 5 (GitHub variables) and 7 (this module). It creates billable resources and changes IAM.

- `firestore_location` must be the location the Firestore console shows for `(default)`.
- The plan must show `google_firestore_database.default` as **import**, never replace or destroy (`prevent_destroy` stops it anyway).
- Actions → Terraform plans from `main`, and applies only when "apply" is ticked. Its account changes settings but cannot read a document or enable an API: a new API goes in `bootstrap/main.tf`.
- `alert_emails` and `billing_account_id` are `sensitive`, because the workflow's logs are public. Don't copy them into a resource name, a display name or an output.

On `rdvia-b824f` (staging) the identity pool, its provider and `operator-admin` already exist: `adopt_existing = true` imports them. Leave it out for a new project. For production, keep both states in a separate project (ADR-0025).

## What it costs

Cloud Monitoring bills by volume, and log-based metrics, uptime checks and alerting conditions each have their own lines and free allotments. Check them on the [pricing page](https://cloud.google.com/stackdriver/pricing) before the first apply: the free tiers change, so this README does not quote them. PITR and backups are billed as Firestore storage ([Firestore pricing](https://cloud.google.com/firestore/pricing)). The staging example turns weekly backups off. It keeps PITR on, because the real waitlist is there for now.

## Changing a log line

The counters in `metrics.tf` match exact `jsonPayload.message` strings that the functions write. Renaming one of those log lines breaks its metric without any error. Two tests pin the strings and fail when one drifts:

- `tests/plan.tftest.hcl`, run `log_metric_contract`;
- `services/functions/src/log-contract.test.ts`.
