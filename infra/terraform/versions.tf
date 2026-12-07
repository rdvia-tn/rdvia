terraform {
  # Exact pins (CLAUDE.md). Upgrade both on purpose and re-run `terraform test`.
  required_version = "1.17.3"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "8.12.0"
    }
  }

  # State lives in a GCS bucket per environment, given at init time:
  #   terraform init -backend-config=envs/staging.backend.hcl
  # (see README.md). Partial configuration keeps project ids out of this file.
  backend "gcs" {}
}

provider "google" {
  project               = var.project_id
  region                = var.region
  user_project_override = true
  billing_project       = var.project_id
}
