# Black-box checks from Google's checkers. /health answers 200 only when Firestore answers too.
locals {
  uptime_targets = merge(
    { functions = { host = local.functions_host, path = "/health" } },
    var.voice_worker_host == "" ? {} : { voice = { host = var.voice_worker_host, path = "/health" } },
  )
}

resource "google_monitoring_uptime_check_config" "health" {
  for_each     = local.uptime_targets
  display_name = "${local.name} ${each.key} health"
  timeout      = "10s"
  period       = "60s"
  user_labels  = local.labels

  http_check {
    path         = each.value.path
    port         = 443
    use_ssl      = true
    validate_ssl = true
  }

  monitored_resource {
    type   = "uptime_url"
    labels = { project_id = var.project_id, host = each.value.host }
  }

  depends_on = [google_project_service.apis]
}

resource "google_monitoring_alert_policy" "uptime" {
  for_each              = local.uptime_targets # known keys: `terraform import` fails on the keys of a resource not created yet
  display_name          = "[${var.environment}] ${each.key} health check failing"
  combiner              = "OR"
  severity              = "CRITICAL"
  notification_channels = local.notification_chans
  user_labels           = local.labels

  conditions {
    display_name = "${each.key} /health failing from more than one region"
    condition_threshold {
      filter          = "metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND resource.type=\"uptime_url\" AND metric.label.check_id=\"${google_monitoring_uptime_check_config.health[each.key].uptime_check_id}\""
      comparison      = "COMPARISON_GT"
      threshold_value = 1
      duration        = "120s"
      aggregations {
        alignment_period     = "60s"
        per_series_aligner   = "ALIGN_NEXT_OLDER"
        cross_series_reducer = "REDUCE_COUNT_FALSE"
        group_by_fields      = ["resource.label.host"]
      }
      trigger {
        count = 1
      }
    }
  }

  alert_strategy {
    auto_close = "1800s"
  }

  documentation {
    content   = "${each.key} /health has failed for 2 minutes from at least two checker regions. A 503 means Firestore did not answer.\n\nRunbook: ${local.runbook}"
    mime_type = "text/markdown"
  }
}
