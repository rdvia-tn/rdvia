# The values for GitHub, under the exact names the workflows read: terraform output github_environment_variables
output "github_environment" {
  description = "GitHub environment these values belong to."
  value       = local.github_environment
}

output "github_environment_variables" {
  description = "Variables to set in that GitHub environment (docs/runbooks/staging-setup.md lists the other ones)."
  value = merge(
    { for name, a in local.accounts : a.variable => google_service_account.github[name].email },
    {
      GCP_PROJECT_ID   = var.project_id
      GCP_WIF_PROVIDER = google_iam_workload_identity_pool_provider.rdvia.name
      TF_STATE_BUCKET  = google_storage_bucket.state.name
    },
  )
}

output "voice_image" {
  description = "Value of the repository variable VOICE_IMAGE, once voice images are wanted."
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.rdvia.repository_id}/voice"
}
