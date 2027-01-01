terraform {
  # Same exact pins as ../versions.tf (CLAUDE.md). Upgrade them together.
  required_version = "1.17.3"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "8.12.0"
    }
  }

  # Its own bucket: this state decides who may act as whom, so the Terraform account of CI has no access to it
  # (ADR-0025 names the one indirect way in). Given at init time:
  #   terraform init -backend-config=envs/staging.backend.hcl
  backend "gcs" {}
}

provider "google" {
  project               = var.project_id
  region                = var.region
  user_project_override = true
  billing_project       = var.project_id
}
