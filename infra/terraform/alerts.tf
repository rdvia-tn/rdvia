# Plan and apply logs are public with the repository: the addresses are sensitive, so they must not become resource
# keys or display names (ADR-0025).
resource "google_monitoring_notification_channel" "email" {
  count        = nonsensitive(length(local.alert_emails))
  display_name = "${local.name} alerts ${count.index + 1}"
  type         = "email"
  labels       = { email_address = local.alert_emails[count.index] }
  user_labels  = local.labels
}

locals {
  runbook = "https://github.com/mohamedalibenchiekh/rdvia/blob/main/docs/runbooks/alerts.md"

  # Threshold alerts on log-based counters: fire when the sum over `window` is above `above`.
  counter_alerts = {
    dead_letters = {
      title    = "Task dead-lettered"
      metric   = "dead_letters"
      above    = 0
      window   = "300s"
      group_by = ["metric.label.queue"]
      severity = "ERROR"
      doc      = "A task ran out of retries. Read the deadLetters document (queue, error, correlationId) and the logs with that correlationId."
    }
    function_errors = {
      title    = "Functions error rate"
      metric   = "function_errors"
      above    = 10
      window   = "300s"
      group_by = ["metric.label.service"]
      severity = "WARNING"
      doc      = "More than 10 ERROR logs in 5 minutes from one function. Group the entries by jsonPayload.message to find the cause."
    }
    signature_rejected = {
      title    = "Signature rejections"
      metric   = "signature_rejected"
      above    = 20
      window   = "600s"
      group_by = ["metric.label.source"]
      severity = "WARNING"
      doc      = "Many signed requests refused: a rotated secret not updated in Secret Manager, or someone probing the endpoints."
    }
  }
}

resource "google_monitoring_alert_policy" "counter" {
  for_each              = local.counter_alerts
  display_name          = "[${var.environment}] ${each.value.title}"
  combiner              = "OR"
  severity              = each.value.severity
  notification_channels = local.notification_chans
  user_labels           = local.labels

  conditions {
    display_name = each.value.title
    condition_threshold {
      filter          = "metric.type=\"${local.metric_type[each.value.metric]}\" AND ${local.run_resource}"
      comparison      = "COMPARISON_GT"
      threshold_value = each.value.above
      duration        = "0s"
      aggregations {
        alignment_period     = each.value.window
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
        group_by_fields      = each.value.group_by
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
    content   = "${each.value.doc}\n\nRunbook: ${local.runbook}"
    mime_type = "text/markdown"
  }
}

# Money: page on the first occurrence, from the log entry itself.
resource "google_monitoring_alert_policy" "payment_mismatch" {
  display_name          = "[${var.environment}] Payment amount mismatch"
  combiner              = "OR"
  severity              = "CRITICAL"
  notification_channels = local.notification_chans
  user_labels           = local.labels

  conditions {
    display_name = "payment amount mismatch logged"
    condition_matched_log {
      filter = google_logging_metric.counter["payment_mismatch"].filter
    }
  }

  alert_strategy {
    # Required for log-match conditions.
    notification_rate_limit {
      period = "3600s"
    }
    auto_close = "86400s"
  }

  documentation {
    content   = "The gateway confirmed an amount that differs from the deposit. The appointment was not confirmed. Check the payment in the Flouci dashboard before contacting the client.\n\nRunbook: ${local.runbook}"
    mime_type = "text/markdown"
  }
}

# 5xx from the public endpoints. Meta retries failed webhook deliveries, so a burst means lost or delayed messages.
resource "google_monitoring_alert_policy" "http_5xx" {
  display_name          = "[${var.environment}] Public endpoints returning 5xx"
  combiner              = "OR"
  severity              = "ERROR"
  notification_channels = local.notification_chans
  user_labels           = local.labels

  conditions {
    display_name = "5xx responses"
    condition_threshold {
      filter          = "metric.type=\"run.googleapis.com/request_count\" AND ${local.run_resource} AND metric.label.response_code_class=\"5xx\" AND resource.label.service_name=one_of(${join(", ", [for s in local.public_services : "\"${s}\""])})"
      comparison      = "COMPARISON_GT"
      threshold_value = 5
      duration        = "0s"
      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
        group_by_fields      = ["resource.label.service_name"]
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
    content   = "More than 5 server errors in 5 minutes from one public function.\n\nRunbook: ${local.runbook}"
    mime_type = "text/markdown"
  }
}
