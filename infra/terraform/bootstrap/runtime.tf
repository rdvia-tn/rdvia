# The functions are built and run as the default compute account. Organizations created after 3 May 2024 no longer
# give it Editor (https://docs.cloud.google.com/iam/docs/service-account-types), so its roles are listed here. Access to
# the secrets is granted one by one by the Firebase CLI on deploy.
resource "google_project_iam_member" "runtime" {
  for_each = toset([
    "roles/cloudbuild.builds.builder",
    "roles/cloudtasks.enqueuer",
    "roles/datastore.user",
    "roles/eventarc.eventReceiver",
    "roles/firebaseauth.admin",
    "roles/run.invoker", # Cloud Tasks, Scheduler and Eventarc call private functions as this account
  ])
  project = var.project_id
  role    = each.value
  member  = "serviceAccount:${local.compute_account}"

  depends_on = [google_project_service.apis]
}

# `actAs` on that one account, never on the whole project: the deploy attaches it to each function, and the functions put
# their own identity on the tasks they enqueue.
resource "google_service_account_iam_member" "act_as_runtime" {
  for_each = {
    deploy  = google_service_account.github["deploy"].member
    runtime = "serviceAccount:${local.compute_account}"
  }
  service_account_id = "projects/${var.project_id}/serviceAccounts/${local.compute_account}"
  role               = "roles/iam.serviceAccountUser"
  member             = each.value

  depends_on = [google_project_service.apis]
}
