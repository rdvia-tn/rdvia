# Rdvia production-readiness resources for one environment (ADR-0013): Firestore protection and retention,
# log-based metrics, alerts, SLOs, uptime checks, a dashboard and a budget. Firebase itself (Functions, Hosting,
# rules, indexes) stays deployed by the Firebase CLI; this module never touches those.

data "google_project" "this" {}

locals {
  name   = "rdvia-${var.environment}"
  labels = { app = "rdvia", environment = var.environment, managed-by = "terraform" }

  # 2nd gen functions run as Cloud Run services named after the function, lowercased.
  functions_host     = "${var.region}-${var.project_id}.cloudfunctions.net"
  run_resource       = "resource.type=\"cloud_run_revision\""
  webhook_service    = "whatsappwebhook"
  public_services    = ["whatsappwebhook", "flouciwebhook", "health", "api", "voiceagent"]
  alert_emails       = distinct(var.alert_emails)
  notification_chans = [for c in google_monitoring_notification_channel.email : c.id]
}

resource "google_project_service" "apis" {
  for_each = toset([
    "firestore.googleapis.com",
    "logging.googleapis.com",
    "monitoring.googleapis.com",
    "billingbudgets.googleapis.com",
  ])
  service = each.value
  # Firebase needs these whatever Terraform does; destroying this module must not switch them off.
  disable_on_destroy = false
}
