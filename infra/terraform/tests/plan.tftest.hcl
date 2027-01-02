# `terraform test` with a mocked Google provider: no credentials, no network, no state bucket.
# Run from infra/terraform: terraform init -backend=false && terraform test

mock_provider "google" {
  # Mocked computed values (SLO names, check ids) are known at plan time, so plan-only runs can assert on them.
  override_during = plan

  mock_data "google_project" {
    defaults = {
      number = "123456789012"
    }
  }
  mock_resource "google_monitoring_slo" {
    defaults = {
      name = "projects/demo/services/rdvia-prod/serviceLevelObjectives/mock"
    }
  }
  mock_resource "google_monitoring_uptime_check_config" {
    defaults = {
      uptime_check_id = "mock-check"
    }
  }
}

# The (default) database is imported, which mock providers cannot do.
override_resource {
  target = google_firestore_database.default
  values = {
    name        = "(default)"
    location_id = "europe-west1"
    type        = "FIRESTORE_NATIVE"
  }
}

variables {
  environment        = "prod"
  project_id         = "demo-project"
  firestore_location = "europe-west1"
  alert_emails       = ["oncall@example.com"]
}

run "production_defaults" {
  command = plan

  assert {
    condition     = google_firestore_database.default.point_in_time_recovery_enablement == "POINT_IN_TIME_RECOVERY_ENABLED"
    error_message = "PITR must be on by default."
  }
  assert {
    condition     = google_firestore_database.default.delete_protection_state == "DELETE_PROTECTION_ENABLED"
    error_message = "Delete protection must be on."
  }
  assert {
    condition     = google_firestore_database.default.deletion_policy == "ABANDON"
    error_message = "Terraform must never delete the database."
  }
  assert {
    condition     = google_firestore_backup_schedule.daily[0].retention == "604800s" && google_firestore_backup_schedule.weekly[0].retention == "4838400s"
    error_message = "Backups: 7 daily days, 8 weekly weeks."
  }
  assert {
    condition     = google_firestore_backup_schedule.weekly[0].weekly_recurrence[0].day == "SUNDAY"
    error_message = "Weekly backup runs on Sunday."
  }
  assert {
    condition     = alltrue([for c in ["messages", "webhookEvents", "deadLetters", "auditLog", "rateLimits", "pushTickets", "supportAccess", "operatorAudit"] : contains(keys(google_firestore_field.ttl), c)])
    error_message = "TTL must cover the retention collections."
  }
  assert {
    condition     = alltrue([for f in google_firestore_field.ttl : f.field == "expireAt"])
    error_message = "TTL field is expireAt."
  }
  assert {
    condition     = length(google_monitoring_notification_channel.email) == 1
    error_message = "One email channel per address."
  }
  assert {
    condition     = google_monitoring_notification_channel.email[0].display_name == "rdvia-prod alerts 1"
    error_message = "Plan output is public: a channel's name must not carry the address."
  }
  assert {
    condition     = google_monitoring_slo.webhook_latency.goal == 0.95 && google_monitoring_slo.webhook_latency.request_based_sli[0].distribution_cut[0].range[0].max == 2000
    error_message = "Webhook SLO: 95% under 2 s."
  }
  assert {
    condition     = strcontains(google_monitoring_slo.webhook_latency.request_based_sli[0].distribution_cut[0].distribution_filter, "resource.label.service_name=\"whatsappwebhook\"")
    error_message = "Webhook SLO reads the whatsappWebhook Cloud Run service."
  }
  assert {
    condition     = google_monitoring_slo.reminder_delivery.goal == 0.99
    error_message = "Reminder SLO: 99%."
  }
  assert {
    condition     = length(google_monitoring_alert_policy.burn_rate) == 4
    error_message = "Fast and slow burn alerts for both SLOs."
  }
  assert {
    condition     = google_monitoring_alert_policy.burn_rate["webhook-latency-fast"].conditions[0].condition_threshold[0].filter == "select_slo_burn_rate(\"projects/demo/services/rdvia-prod/serviceLevelObjectives/mock\", \"3600s\")"
    error_message = "Burn-rate selector syntax."
  }
  assert {
    condition     = google_monitoring_alert_policy.payment_mismatch.alert_strategy[0].notification_rate_limit[0].period == "3600s"
    error_message = "Log-match alerts need a notification rate limit."
  }
  assert {
    condition     = google_monitoring_uptime_check_config.health["functions"].monitored_resource[0].labels.host == "europe-west1-demo-project.cloudfunctions.net"
    error_message = "Uptime check targets the health function."
  }
  assert {
    condition     = !contains(keys(google_monitoring_uptime_check_config.health), "voice")
    error_message = "No voice check without a host."
  }
  assert {
    condition     = toset(keys(google_monitoring_alert_policy.uptime)) == toset(["functions"]) && strcontains(google_monitoring_alert_policy.uptime["functions"].conditions[0].condition_threshold[0].filter, "metric.label.check_id=\"mock-check\"")
    error_message = "The uptime alert watches the uptime check."
  }
  assert {
    condition     = length(jsondecode(google_monitoring_dashboard.overview.dashboard_json).mosaicLayout.tiles) == 7
    error_message = "Dashboard JSON renders and has its 7 tiles."
  }
  # The API refuses `color` and `direction` on the threshold of an XyChart, which no plan shows:
  # https://docs.cloud.google.com/monitoring/api/ref_v3/rest/v1/projects.dashboards#Threshold
  assert {
    condition = alltrue(flatten([
      for tile in jsondecode(google_monitoring_dashboard.overview.dashboard_json).mosaicLayout.tiles : [
        for threshold in try(tile.widget.xyChart.thresholds, []) : length(setsubtract(keys(threshold), ["value", "label", "targetAxis"])) == 0
      ]
    ]))
    error_message = "A chart threshold may only have value, label and targetAxis."
  }
  # The API leaves out a position of 0 when it returns the dashboard, so writing one shows a change in every plan.
  assert {
    condition = alltrue([
      for tile in jsondecode(google_monitoring_dashboard.overview.dashboard_json).mosaicLayout.tiles :
      try(tile.xPos, null) != 0 && try(tile.yPos, null) != 0
    ])
    error_message = "Leave out xPos and yPos when they are 0."
  }
  assert {
    condition     = length(google_billing_budget.monthly) == 0
    error_message = "No budget without a billing account."
  }
}

# The log lines the metrics count. Renaming one in services/functions breaks a metric silently, so pin them here.
run "log_metric_contract" {
  command = plan

  assert {
    condition     = strcontains(google_logging_metric.counter["dead_letters"].filter, "jsonPayload.message=\"dead letter\"")
    error_message = "dead_letters counts the \"dead letter\" log."
  }
  assert {
    condition     = google_logging_metric.counter["dead_letters"].label_extractors.queue == "EXTRACT(jsonPayload.queue)"
    error_message = "dead_letters is labelled by queue."
  }
  assert {
    condition     = strcontains(google_logging_metric.counter["reminders_sent"].filter, "jsonPayload.message=\"reminder sent\"")
    error_message = "reminders_sent counts \"reminder sent\"."
  }
  assert {
    condition     = strcontains(google_logging_metric.counter["reminders_failed"].filter, "jsonPayload.queue=\"sendReminder\"")
    error_message = "reminders_failed includes dead-lettered reminders."
  }
  assert {
    condition     = strcontains(google_logging_metric.counter["reminders_failed"].filter, "jsonPayload.message=\"reminder missed\"")
    error_message = "reminders_failed includes reminders the dispatcher found too late."
  }
  assert {
    condition     = strcontains(google_logging_metric.counter["reminders_on_time"].filter, "jsonPayload.timeliness=\"on_time\"")
    error_message = "reminders_on_time counts only sends logged as on time."
  }
  assert {
    condition = alltrue([for m in ["reminder failed", "reminder missed", "dead letter", "jsonPayload.timeliness=\"late\""] :
    strcontains(google_logging_metric.counter["reminders_not_on_time"].filter, m)])
    error_message = "reminders_not_on_time counts failed, missed, dead-lettered and late reminders."
  }
  assert {
    condition     = strcontains(google_monitoring_slo.reminder_delivery.request_based_sli[0].good_total_ratio[0].good_service_filter, "rdvia/reminders_on_time")
    error_message = "The delivery SLO's good events are on-time sends."
  }
  assert {
    condition     = strcontains(google_monitoring_slo.reminder_delivery.request_based_sli[0].good_total_ratio[0].bad_service_filter, "rdvia/reminders_not_on_time")
    error_message = "The delivery SLO's bad events include late sends."
  }
  assert {
    condition     = strcontains(google_logging_metric.counter["rate_limited"].filter, "jsonPayload.message=\"rate limited\"")
    error_message = "rate_limited counts \"rate limited\"."
  }
  assert {
    condition     = alltrue([for m in google_logging_metric.counter : startswith(m.filter, "resource.type=\"cloud_run_revision\" AND ")])
    error_message = "All counters read the functions' Cloud Run logs."
  }
}

run "staging_options" {
  command = plan

  variables {
    environment                  = "staging"
    enable_pitr                  = false
    weekly_backup_retention_days = 0
    voice_worker_host            = "voice.example.com"
    billing_account_id           = "000000-000000-000000"
    monthly_budget               = 20
    alert_emails                 = ["oncall@example.com", "second@example.com", "oncall@example.com"]
  }

  # Its own id: with the shared mock id, an alert on the wrong check would pass.
  override_resource {
    target          = google_monitoring_uptime_check_config.health["voice"]
    override_during = plan
    values          = { uptime_check_id = "mock-voice-check" }
  }

  assert {
    condition     = length(google_monitoring_notification_channel.email) == 2 && issensitive(var.alert_emails) && issensitive(var.billing_account_id)
    error_message = "One channel per distinct address, and the addresses stay hidden in the plan."
  }

  assert {
    condition     = google_firestore_database.default.point_in_time_recovery_enablement == "POINT_IN_TIME_RECOVERY_DISABLED"
    error_message = "PITR can be turned off."
  }
  assert {
    condition     = length(google_firestore_backup_schedule.weekly) == 0
    error_message = "Weekly backups can be turned off."
  }
  assert {
    condition     = google_monitoring_uptime_check_config.health["voice"].monitored_resource[0].labels.host == "voice.example.com"
    error_message = "Voice check when a host is set."
  }
  assert {
    condition     = toset(keys(google_monitoring_alert_policy.uptime)) == toset(["functions", "voice"]) && strcontains(google_monitoring_alert_policy.uptime["voice"].conditions[0].condition_threshold[0].filter, "metric.label.check_id=\"mock-voice-check\"")
    error_message = "One uptime alert per check, each on its own check."
  }
  assert {
    condition     = google_billing_budget.monthly[0].amount[0].specified_amount[0].units == "20" && contains(google_billing_budget.monthly[0].budget_filter[0].projects, "projects/123456789012")
    error_message = "Budget on this project."
  }
  assert {
    condition     = google_monitoring_custom_service.rdvia.service_id == "rdvia-staging"
    error_message = "Service id carries the environment."
  }
}

run "rejects_unknown_environment" {
  command = plan

  variables {
    environment = "dev"
  }

  expect_failures = [var.environment]
}

run "rejects_backup_retention_over_14_weeks" {
  command = plan

  variables {
    daily_backup_retention_days = 120
  }

  expect_failures = [var.daily_backup_retention_days]
}
