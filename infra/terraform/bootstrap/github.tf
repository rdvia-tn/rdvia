# Workload identity federation: a workflow run swaps its GitHub token for a short-lived Google one, no key (ADR-0014).
# https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines
# A deleted pool keeps its id for 30 days, so neither the pool nor the provider may be destroyed by accident.
resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "github"
  display_name              = "GitHub Actions"
  description               = "Workflows of rdvia-tn/rdvia"

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.apis]
}

resource "google_iam_workload_identity_pool_provider" "rdvia" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "rdvia"
  display_name                       = "rdvia-tn/rdvia, main only"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }

  # Claims: https://docs.github.com/en/actions/reference/security/oidc
  attribute_mapping = {
    "google.subject"          = "assertion.sub"
    "attribute.repository_id" = "assertion.repository_id"
    # <environment>/<workflow file>, for example staging/deploy.yml. Each service account trusts exactly one value, so
    # code that runs in the deploy job cannot sign in as the Terraform or the operator account.
    "attribute.deployment" = "assertion.environment + '/' + assertion.workflow_ref.extract('/.github/workflows/{file}@')"
  }

  # Only this repository, by numeric id, and only from main. The format of `sub` can change, so nothing relies on it.
  attribute_condition = join(" && ", [
    "assertion.repository_owner_id == '${var.github_owner_id}'",
    "assertion.repository_id == '${var.github_repository_id}'",
    "assertion.ref == 'refs/heads/main'",
  ])

  lifecycle {
    prevent_destroy = true
  }
}

locals {
  # One account per workflow. `variable` is the GitHub variable that holds its email.
  accounts = {
    deploy = {
      # Not "github-deploy": rdvia-b824f already has an older account with that name, made by hand. The JSON key of the
      # pull request previews probably belongs to it, and every branch can use that key: it must not get these roles.
      account_id = "github-firebase-deploy"
      workflow   = "deploy.yml"
      variable   = "GCP_DEPLOY_SA"
      title      = "GitHub: Firebase deploy"
      # Firebase CLI: https://firebase.google.com/docs/projects/iam/permissions
      # No API Keys Viewer: every predefined Firebase role, Hosting Admin included, already holds apikeys.keys.get.
      roles = [
        "roles/cloudfunctions.admin",
        "roles/cloudscheduler.admin",   # the `sweep` schedule
        "roles/cloudtasks.queueAdmin",  # task queues
        "roles/datastore.indexAdmin",   # firestore.indexes.json
        "roles/firebasehosting.admin",  # also holds firebase.projects.get, which every command needs
        "roles/firebaserules.admin",    # Firestore and Storage rules
        "roles/firebasestorage.viewer", # finds the default bucket for the Storage rules
        "roles/secretmanager.viewer",   # checks that the secrets exist, cannot read them
        "roles/serviceusage.serviceUsageConsumer",
      ]
    }
    terraform = {
      account_id = "github-terraform"
      workflow   = "terraform.yml"
      variable   = "GCP_TERRAFORM_SA"
      title      = "GitHub: Terraform"
      # It cannot read a document: https://docs.cloud.google.com/firestore/native/docs/security/iam
      roles = [
        "roles/datastore.backupSchedulesAdmin",
        "roles/datastore.indexAdmin", # TTL fields
        "roles/logging.configWriter", # log-based metrics
        "roles/monitoring.editor",
        "roles/serviceusage.serviceUsageConsumer", # reads the enabled APIs, cannot enable one
      ]
    }
    voice = {
      account_id = "github-voice-image"
      workflow   = "voice-image.yml"
      variable   = "GCP_VOICE_PUSHER_SA"
      title      = "GitHub: voice image push"
      roles      = [] # only on the image repository, below
    }
    operators = {
      account_id = "operator-admin"
      workflow   = "platform-admin.yml"
      variable   = "GCP_OPERATOR_ADMIN_SA"
      title      = "GitHub: Rdvia operators"
      roles      = ["roles/datastore.user", "roles/firebaseauth.admin"]
    }
  }

  account_roles = merge([for name, a in local.accounts : { for role in a.roles : "${name} ${role}" => { account = name, role = role } }]...)
}

resource "google_service_account" "github" {
  for_each     = local.accounts
  account_id   = each.value.account_id
  display_name = each.value.title
  description  = "Used by .github/workflows/${each.value.workflow} (ADR-0025)"

  depends_on = [google_project_service.apis]
}

resource "google_service_account_iam_member" "github" {
  for_each           = local.accounts
  service_account_id = google_service_account.github[each.key].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.deployment/${local.github_environment}/${each.value.workflow}"
}

# `_member` only adds a grant. Never use `_binding` or `_policy` here: they remove the grants Firebase made.
resource "google_project_iam_member" "github" {
  for_each = local.account_roles
  project  = var.project_id
  role     = each.value.role
  member   = google_service_account.github[each.value.account].member
}

# No predefined role changes database settings (point-in-time recovery, delete protection) without also reading documents.
resource "google_project_iam_custom_role" "database_settings" {
  role_id     = "rdviaFirestoreSettings"
  title       = "Rdvia: Firestore database settings"
  description = "Change database settings, without access to documents"
  permissions = ["datastore.databases.getMetadata", "datastore.databases.list", "datastore.databases.update"]

  depends_on = [google_project_service.apis]
}

resource "google_project_iam_member" "database_settings" {
  project = var.project_id
  role    = google_project_iam_custom_role.database_settings.name
  member  = google_service_account.github["terraform"].member
}

resource "google_storage_bucket_iam_member" "state" {
  bucket = google_storage_bucket.state.name
  role   = "roles/storage.objectAdmin"
  member = google_service_account.github["terraform"].member
}

resource "google_billing_account_iam_member" "budget" {
  count              = nonsensitive(var.billing_account_id == "") ? 0 : 1
  billing_account_id = var.billing_account_id
  role               = "roles/billing.costsManager"
  member             = google_service_account.github["terraform"].member
}

resource "google_artifact_registry_repository_iam_member" "voice" {
  location   = google_artifact_registry_repository.rdvia.location
  repository = google_artifact_registry_repository.rdvia.name
  role       = "roles/artifactregistry.writer"
  member     = google_service_account.github["voice"].member
}
