# rdvia-b824f had its identity pool, provider and operator account before this module (ADR-0025): adopt them instead of
# creating them. A deleted pool keeps its id for 30 days, so they cannot be made again from scratch either.
# Set adopt_existing only where all three exist: an import of something missing fails the plan.
import {
  for_each = var.adopt_existing ? toset(["github"]) : toset([])
  to       = google_iam_workload_identity_pool.github
  id       = "projects/${var.project_id}/locations/global/workloadIdentityPools/${each.key}"
}

import {
  for_each = var.adopt_existing ? toset(["rdvia"]) : toset([])
  to       = google_iam_workload_identity_pool_provider.rdvia
  id       = "projects/${var.project_id}/locations/global/workloadIdentityPools/github/providers/${each.key}"
}

import {
  for_each = var.adopt_existing ? toset(["operators"]) : toset([])
  to       = google_service_account.github[each.key]
  id       = "projects/${var.project_id}/serviceAccounts/operator-admin@${var.project_id}.iam.gserviceaccount.com"
}
