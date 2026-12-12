# The two SLOs of docs/architecture.md, with multi-window burn-rate alerts (Google SRE workbook, "Alerting on
# SLOs"): page when the budget burns 14.4x too fast over 1 hour (2% of a 28-day budget), warn at 6x over 6 hours.

resource "google_monitoring_custom_service" "rdvia" {
  service_id   = local.name
  display_name = "Rdvia (${var.environment})"
  user_labels  = local.labels
  depends_on   = [google_project_service.apis]
}

resource "google_monitoring_slo" "webhook_latency" {
  service             = google_monitoring_custom_service.rdvia.service_id
  slo_id              = "webhook-latency"
  display_name        = "WhatsApp webhook acknowledged in < ${var.webhook_latency_threshold_ms} ms"
  goal                = var.webhook_latency_goal
  rolling_period_days = var.slo_period_days
  user_labels         = local.labels

  request_based_sli {
    distribution_cut {
      distribution_filter = "metric.type=\"run.googleapis.com/request_latencies\" AND ${local.run_resource} AND resource.label.service_name=\"${local.webhook_service}\""
      range {
        max = var.webhook_latency_threshold_ms
      }
    }
  }
}

resource "google_monitoring_slo" "reminder_delivery" {
  service             = google_monitoring_custom_service.rdvia.service_id
  slo_id              = "reminder-delivery"
  display_name        = "Reminders delivered to WhatsApp on time (by due time + 5 min)"
  goal                = var.reminder_delivery_goal
  rolling_period_days = var.slo_period_days
  user_labels         = local.labels

  request_based_sli {
    good_total_ratio {
      good_service_filter = "metric.type=\"${local.metric_type["reminders_on_time"]}\" AND ${local.run_resource}"
      bad_service_filter  = "metric.type=\"${local.metric_type["reminders_not_on_time"]}\" AND ${local.run_resource}"
    }
  }
}

locals {
  slos = {
    webhook-latency   = google_monitoring_slo.webhook_latency
    reminder-delivery = google_monitoring_slo.reminder_delivery
  }
  burn_windows = {
    fast = { lookback = "3600s", rate = 14.4, severity = "CRITICAL", duration = "0s" }
    slow = { lookback = "21600s", rate = 6, severity = "WARNING", duration = "0s" }
  }
  burn_alerts = { for pair in setproduct(keys(local.slos), keys(local.burn_windows)) : "${pair[0]}-${pair[1]}" => {
    slo    = pair[0]
    window = local.burn_windows[pair[1]]
    speed  = pair[1]
  } }
}

resource "google_monitoring_alert_policy" "burn_rate" {
  for_each              = local.burn_alerts
  display_name          = "[${var.environment}] SLO ${each.value.slo}: ${each.value.speed} error-budget burn"
  combiner              = "OR"
  severity              = each.value.window.severity
  notification_channels = local.notification_chans
  user_labels           = local.labels

  conditions {
    display_name = "burn rate > ${each.value.window.rate} over ${each.value.window.lookback}"
    condition_threshold {
      filter          = "select_slo_burn_rate(\"${local.slos[each.value.slo].name}\", \"${each.value.window.lookback}\")"
      comparison      = "COMPARISON_GT"
      threshold_value = each.value.window.rate
      duration        = each.value.window.duration
    }
  }

  alert_strategy {
    auto_close = "3600s"
  }

  documentation {
    content   = "The ${each.value.slo} SLO is spending its error budget ${each.value.window.rate}x faster than sustainable.\n\nRunbook: ${local.runbook}"
    mime_type = "text/markdown"
  }
}
