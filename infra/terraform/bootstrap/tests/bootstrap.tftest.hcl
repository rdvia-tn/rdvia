# `terraform test` with a mocked Google provider: no credentials, no network, no state bucket.
# Run from infra/terraform/bootstrap: terraform init -backend=false && terraform test
# These runs pin who may sign in and with which roles. They cannot prove that Google accepts the values.

mock_provider "google" {
  override_during = plan

  mock_data "google_project" {
    defaults = {
      number = "123456789012"
    }
  }
  mock_resource "google_project_iam_custom_role" {
    defaults = {
      name = "projects/demo-project/roles/rdviaFirestoreSettings"
    }
  }
}

# Overrides and not mock defaults: a mocked provider cannot import (adopt.tf).
override_resource {
  target          = google_iam_workload_identity_pool.github
  override_during = plan
  values = {
    name = "projects/123456789012/locations/global/workloadIdentityPools/github"
  }
}

override_resource {
  target          = google_iam_workload_identity_pool_provider.rdvia
  override_during = plan
  values = {
    name = "projects/123456789012/locations/global/workloadIdentityPools/github/providers/rdvia"
  }
}

override_resource {
  target          = google_service_account.github["deploy"]
  override_during = plan
  values = {
    email  = "github-firebase-deploy@demo-project.iam.gserviceaccount.com"
    member = "serviceAccount:github-firebase-deploy@demo-project.iam.gserviceaccount.com"
    name   = "projects/demo-project/serviceAccounts/github-firebase-deploy@demo-project.iam.gserviceaccount.com"
  }
}

override_resource {
  target          = google_service_account.github["terraform"]
  override_during = plan
  values = {
    email  = "github-terraform@demo-project.iam.gserviceaccount.com"
    member = "serviceAccount:github-terraform@demo-project.iam.gserviceaccount.com"
    name   = "projects/demo-project/serviceAccounts/github-terraform@demo-project.iam.gserviceaccount.com"
  }
}

override_resource {
  target          = google_service_account.github["voice"]
  override_during = plan
  values = {
    email  = "github-voice-image@demo-project.iam.gserviceaccount.com"
    member = "serviceAccount:github-voice-image@demo-project.iam.gserviceaccount.com"
    name   = "projects/demo-project/serviceAccounts/github-voice-image@demo-project.iam.gserviceaccount.com"
  }
}

override_resource {
  target          = google_service_account.github["operators"]
  override_during = plan
  values = {
    email  = "operator-admin@demo-project.iam.gserviceaccount.com"
    member = "serviceAccount:operator-admin@demo-project.iam.gserviceaccount.com"
    name   = "projects/demo-project/serviceAccounts/operator-admin@demo-project.iam.gserviceaccount.com"
  }
}

variables {
  environment  = "staging"
  project_id   = "demo-project"
  state_bucket = "demo-project-tfstate"
}

run "only_main_of_this_repository_signs_in" {
  command = plan

  assert {
    condition     = google_iam_workload_identity_pool_provider.rdvia.attribute_condition == "assertion.repository_owner_id == '367409625' && assertion.repository_id == '1484861381' && assertion.ref == 'refs/heads/main'"
    error_message = "The provider must check the owner, the repository and the branch."
  }
  assert {
    condition     = google_iam_workload_identity_pool_provider.rdvia.attribute_mapping["attribute.deployment"] == "assertion.environment + '/' + assertion.workflow_ref.extract('/.github/workflows/{file}@')"
    error_message = "attribute.deployment is <environment>/<workflow file>, the value each account trusts."
  }
  assert {
    condition     = google_iam_workload_identity_pool_provider.rdvia.oidc[0].issuer_uri == "https://token.actions.githubusercontent.com"
    error_message = "Only GitHub's issuer."
  }
  assert {
    condition = { for name, b in google_service_account_iam_member.github : name => trimprefix(b.member, "principalSet://iam.googleapis.com/projects/123456789012/locations/global/workloadIdentityPools/github/attribute.deployment/") } == {
      deploy    = "staging/deploy.yml"
      operators = "staging/platform-admin.yml"
      terraform = "staging/terraform.yml"
      voice     = "staging/voice-image.yml"
    }
    error_message = "Each account trusts one workflow file in one GitHub environment."
  }
  assert {
    condition     = alltrue([for name, b in google_service_account_iam_member.github : b.service_account_id == google_service_account.github[name].name && b.role == "roles/iam.workloadIdentityUser"])
    error_message = "Each trust is on its own account."
  }
}

run "least_privilege" {
  command = plan

  # Never "github-deploy": rdvia-b824f already has that account, made by hand. Creating it again fails, and its key would
  # get these roles.
  assert {
    condition = { for name, a in google_service_account.github : name => a.account_id } == {
      deploy    = "github-firebase-deploy"
      operators = "operator-admin"
      terraform = "github-terraform"
      voice     = "github-voice-image"
    }
    error_message = "Account ids: the runbook and ADR-0025 name them. github-deploy is an older account, made by hand."
  }

  # Exact lists, so that every new role is a change here too. Never add one that grants roles, changes who may sign in,
  # acts as any account, or reads secrets or documents.
  assert {
    condition = toset([for m in google_project_iam_member.github : m.role if m.member == google_service_account.github["deploy"].member]) == toset([
      "roles/cloudfunctions.admin", "roles/cloudscheduler.admin", "roles/cloudtasks.queueAdmin",
      "roles/datastore.indexAdmin", "roles/firebasehosting.admin", "roles/firebaserules.admin",
      "roles/firebasestorage.viewer", "roles/secretmanager.viewer", "roles/serviceusage.serviceUsageConsumer",
    ])
    error_message = "The deploy account has these nine roles and nothing else."
  }
  assert {
    condition = toset([for m in google_project_iam_member.github : m.role if m.member == google_service_account.github["terraform"].member]) == toset([
      "roles/datastore.backupSchedulesAdmin", "roles/datastore.indexAdmin", "roles/logging.configWriter",
      "roles/monitoring.editor", "roles/serviceusage.serviceUsageConsumer",
    ])
    error_message = "The Terraform account has these five roles, the custom one below, and nothing else."
  }
  assert {
    condition = toset([for m in google_project_iam_member.runtime : m.role]) == toset([
      "roles/cloudbuild.builds.builder", "roles/cloudtasks.enqueuer", "roles/datastore.user",
      "roles/eventarc.eventReceiver", "roles/firebaseauth.admin", "roles/run.invoker",
    ]) && alltrue([for m in google_project_iam_member.runtime : m.member == "serviceAccount:123456789012-compute@developer.gserviceaccount.com"])
    error_message = "The functions' runtime account has these six roles and nothing else."
  }
  assert {
    condition     = toset([for m in google_project_iam_member.github : m.role if m.member == google_service_account.github["operators"].member]) == toset(["roles/datastore.user", "roles/firebaseauth.admin"])
    error_message = "The operator account has these two roles and nothing else."
  }
  assert {
    condition     = length([for m in google_project_iam_member.github : m if m.member == google_service_account.github["voice"].member]) == 0 && google_artifact_registry_repository_iam_member.voice.role == "roles/artifactregistry.writer"
    error_message = "The voice account only writes to the image repository."
  }
  assert {
    condition     = alltrue([for m in google_service_account_iam_member.act_as_runtime : m.service_account_id == "projects/demo-project/serviceAccounts/123456789012-compute@developer.gserviceaccount.com"])
    error_message = "actAs only on the functions' runtime account."
  }
  assert {
    condition = { for name, m in google_service_account_iam_member.act_as_runtime : name => m.member } == {
      deploy  = google_service_account.github["deploy"].member
      runtime = "serviceAccount:123456789012-compute@developer.gserviceaccount.com"
    }
    error_message = "Only the deploy account and the runtime account itself act as the runtime account."
  }
  assert {
    condition     = toset(google_project_iam_custom_role.database_settings.permissions) == toset(["datastore.databases.getMetadata", "datastore.databases.list", "datastore.databases.update"])
    error_message = "The custom role changes settings and never reads documents."
  }
  assert {
    condition     = google_storage_bucket_iam_member.state.member == google_service_account.github["terraform"].member && google_project_iam_member.database_settings.member == google_service_account.github["terraform"].member
    error_message = "Only the Terraform account reads the state and changes database settings."
  }
}

run "state_bucket_is_private_and_versioned" {
  command = plan

  assert {
    condition     = google_storage_bucket.state.public_access_prevention == "enforced" && google_storage_bucket.state.uniform_bucket_level_access && google_storage_bucket.state.versioning[0].enabled
    error_message = "State: no public access, versioned."
  }
}

run "old_voice_images_are_deleted" {
  command = plan

  assert {
    condition = { for p in google_artifact_registry_repository.rdvia.cleanup_policies : p.id => p.action } == {
      "keep-newest" = "KEEP"
      "delete-old"  = "DELETE"
    }
    error_message = "One rule keeps images, one deletes them."
  }
  assert {
    condition     = one(flatten([for p in google_artifact_registry_repository.rdvia.cleanup_policies : p.most_recent_versions[*].keep_count])) == 10
    error_message = "The 10 newest images stay, whatever their age."
  }
  assert {
    condition     = one(flatten([for p in google_artifact_registry_repository.rdvia.cleanup_policies : p.condition[*].older_than])) == "2592000s"
    error_message = "The others go after 30 days."
  }
  assert {
    condition     = google_artifact_registry_repository.rdvia.cleanup_policy_dry_run != true
    error_message = "A dry run deletes nothing."
  }
}

# The names are the ones the workflows read; infra/tests/environments.test.mjs checks them against the workflow files.
run "outputs_match_the_github_variables" {
  command = plan

  assert {
    condition = output.github_environment_variables == {
      GCP_DEPLOY_SA         = "github-firebase-deploy@demo-project.iam.gserviceaccount.com"
      GCP_OPERATOR_ADMIN_SA = "operator-admin@demo-project.iam.gserviceaccount.com"
      GCP_PROJECT_ID        = "demo-project"
      GCP_TERRAFORM_SA      = "github-terraform@demo-project.iam.gserviceaccount.com"
      GCP_VOICE_PUSHER_SA   = "github-voice-image@demo-project.iam.gserviceaccount.com"
      GCP_WIF_PROVIDER      = "projects/123456789012/locations/global/workloadIdentityPools/github/providers/rdvia"
      TF_STATE_BUCKET       = "demo-project-tfstate"
    }
    error_message = "Outputs carry the GitHub variable names and values."
  }
  assert {
    condition     = output.github_environment == "staging" && output.voice_image == "europe-west1-docker.pkg.dev/demo-project/rdvia/voice"
    error_message = "Environment name and image path."
  }
  assert {
    condition     = length(google_billing_account_iam_member.budget) == 0
    error_message = "No grant on a billing account unless one is given."
  }
}

run "production_uses_its_own_github_environment" {
  command = plan

  variables {
    environment        = "prod"
    billing_account_id = "000000-000000-000000"
  }

  assert {
    condition     = output.github_environment == "production" && alltrue([for b in google_service_account_iam_member.github : strcontains(b.member, "/attribute.deployment/production/")])
    error_message = "A staging run must never reach a production account."
  }
  assert {
    condition     = google_billing_account_iam_member.budget[0].role == "roles/billing.costsManager" && issensitive(var.billing_account_id)
    error_message = "Budget rights only, and the billing account stays hidden."
  }
}

run "rejects_a_repository_name_instead_of_its_id" {
  command = plan

  variables {
    github_repository_id = "rdvia-tn/rdvia"
  }

  expect_failures = [var.github_repository_id]
}

# With the imports on, their targets must exist in this module. The ids are checked in infra/tests/environments.test.mjs:
# a test cannot see what is imported.
run "adopting_what_exists_plans" {
  command = plan

  variables {
    adopt_existing = true
  }

  assert {
    condition     = strcontains(google_iam_workload_identity_pool_provider.rdvia.attribute_condition, "assertion.ref == 'refs/heads/main'")
    error_message = "An adopted provider gets this module's condition, like a new one."
  }
}
