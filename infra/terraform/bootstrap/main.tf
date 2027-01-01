# What GitHub Actions needs before it can do anything in a project (ADR-0025): APIs, workload identity federation,
# one service account per workflow with its roles, the main module's state bucket and the voice image repository.
# Applied by hand by the project owner, once per project, never from CI: it grants roles.
# Steps in order: docs/runbooks/staging-setup.md.

data "google_project" "this" {}

locals {
  # Names of the GitHub environments the workflows use.
  github_environment = var.environment == "prod" ? "production" : "staging"
  compute_account    = "${data.google_project.this.number}-compute@developer.gserviceaccount.com"
}

resource "google_project_service" "apis" {
  for_each = toset([
    # Identity: federation, and the service accounts behind it.
    "cloudresourcemanager.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "serviceusage.googleapis.com",
    "sts.googleapis.com",
    # Firebase products.
    "firebase.googleapis.com",
    "firebaseappcheck.googleapis.com",
    "firebaseextensions.googleapis.com", # the Firebase CLI calls it on every functions deploy
    "firebasehosting.googleapis.com",
    "firebaserules.googleapis.com",
    "firebasestorage.googleapis.com",
    "firestore.googleapis.com",
    "identitytoolkit.googleapis.com",
    "recaptchaenterprise.googleapis.com",
    # Cloud Functions 2nd gen and what they run on.
    "artifactregistry.googleapis.com",
    "cloudbuild.googleapis.com",
    "cloudfunctions.googleapis.com",
    "cloudscheduler.googleapis.com",
    "cloudtasks.googleapis.com",
    "compute.googleapis.com", # creates the default compute account the functions run as
    "eventarc.googleapis.com",
    "pubsub.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "storage.googleapis.com",
    # The main module.
    "billingbudgets.googleapis.com",
    "cloudbilling.googleapis.com",
    "logging.googleapis.com",
    "monitoring.googleapis.com",
  ])
  service = each.value
  # Destroying this module must not switch off a running project.
  disable_on_destroy = false
}

# State of the main module (infra/terraform). Versioned, so that a bad state can be rolled back.
resource "google_storage_bucket" "state" {
  name                        = var.state_bucket
  location                    = var.state_bucket_location
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  versioning {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.apis]
}

# Images of the voice worker (voice-image.yml pushes, the VM pulls: docs/voice-deploy.md). Empty costs nothing.
resource "google_artifact_registry_repository" "rdvia" {
  repository_id = "rdvia"
  location      = var.region
  format        = "DOCKER"
  description   = "Voice worker images"

  # Each push to main that touches services/voice adds an image. Keep the 10 newest, delete the others after 30 days;
  # an image that matches both rules is kept. https://docs.cloud.google.com/artifact-registry/docs/repositories/cleanup-policy
  cleanup_policies {
    id     = "keep-newest"
    action = "KEEP"
    most_recent_versions {
      keep_count = 10
    }
  }
  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition {
      tag_state  = "ANY"
      older_than = "2592000s" # 30 days
    }
  }

  depends_on = [google_project_service.apis]
}
