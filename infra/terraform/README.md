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

## Check locally (no credentials)

Needs Terraform 1.17.3 (`versions.tf` pins it; CI installs it with a checksum through `.github/actions/setup-terraform`).

```bash
cd infra/terraform
terraform fmt -check -recursive
terraform init -backend=false
terraform validate
terraform test
```

## One-time setup per environment (manual, costs money)

Ask before each step: they create billable resources or change IAM. Replace `<project>` with the environment's project id (staging first).

1. **State bucket** (one for all environments, in the production project or a separate admin project), with versioning so a bad state can be rolled back:

   ```bash
   gcloud storage buckets create gs://<state-bucket> --project <admin-project> --location EU --uniform-bucket-level-access --public-access-prevention
   gcloud storage buckets update gs://<state-bucket> --versioning
   ```

2. **Service account for Terraform** in `<project>`. It needs these roles (check them against the [IAM roles reference](https://cloud.google.com/iam/docs/understanding-roles)):
   - `roles/datastore.owner`: database settings, backup schedules, TTL fields;
   - `roles/logging.configWriter`: log-based metrics;
   - `roles/monitoring.editor`: alerts, channels, uptime checks, SLOs, dashboards;
   - `roles/serviceusage.serviceUsageAdmin`: enabling APIs;
   - `roles/storage.objectAdmin` on the state bucket only;
   - for the budget, `roles/billing.costsManager` on the billing account.
3. **Workload identity federation** for GitHub Actions: a pool and an OIDC provider restricted to this repository, then `roles/iam.workloadIdentityUser` for that principal on the service account. Follow [google-github-actions/auth → Workload Identity Federation through a Service Account](https://github.com/google-github-actions/auth#workload-identity-federation-through-a-service-account). Set the provider's attribute condition to `assertion.repository=='mohamedalibenchiekh/rdvia'`.
4. **tfvars and backend files**:
   - `cp envs/staging.tfvars.example envs/staging.tfvars`;
   - `cp envs/staging.backend.hcl.example envs/staging.backend.hcl`;
   - fill both in. They are git-ignored.
   - `firestore_location` must be the location the Firestore console shows for `(default)`.
5. **First apply** from your machine (`gcloud auth application-default login` with an account that holds the roles above):

   ```bash
   terraform init -backend-config=envs/staging.backend.hcl
   terraform plan -var-file=envs/staging.tfvars -out=tfplan
   terraform apply tfplan
   ```

   The plan must show `google_firestore_database.default` as **import**, never replace or destroy (`prevent_destroy` stops it anyway). Email channels send a verification mail to each address.

6. **GitHub** (repository settings, done by you):
   - repository variables `GCP_WIF_PROVIDER` and `TF_STATE_BUCKET`;
   - in each environment (`staging`, `production`), variables `GCP_PROJECT_ID` and `GCP_TERRAFORM_SA`, and the secret `TFVARS` (the tfvars file content);
   - required reviewers on `production`.

   After that, Actions → Terraform plans, and applies only when "apply" is ticked.

## What it costs

Cloud Monitoring bills by volume, and log-based metrics, uptime checks and alerting conditions each have their own lines and free allotments. Check them on the [pricing page](https://cloud.google.com/stackdriver/pricing) before the first apply: the free tiers change, so this README does not quote them. PITR and backups are billed as Firestore storage ([Firestore pricing](https://cloud.google.com/firestore/pricing)). The staging example turns PITR and weekly backups off.

## Changing a log line

The counters in `metrics.tf` match exact `jsonPayload.message` strings that the functions write. Renaming one of those log lines breaks its metric without any error. Two tests pin the strings and fail when one drifts:

- `tests/plan.tftest.hcl`, run `log_metric_contract`;
- `services/functions/test/log-contract.test.ts`.
