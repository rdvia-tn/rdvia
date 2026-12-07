# Log-based counters built from the functions' structured logs (services/functions/src/log.ts writes `message` and
# context fields into jsonPayload). Message strings are part of the contract: tests/plan.tftest.hcl and
# services/functions/test/log-contract.test.ts pin them.

locals {
  log_base = "${local.run_resource} AND "

  log_metrics = {
    dead_letters = {
      description = "Tasks that ran out of retries and went to the deadLetters collection, by queue."
      filter      = "jsonPayload.message=\"dead letter\""
      labels      = { queue = "EXTRACT(jsonPayload.queue)" }
    }
    reminders_sent = {
      description = "Reminders accepted by WhatsApp."
      filter      = "jsonPayload.message=\"reminder sent\""
      labels      = {}
    }
    reminders_failed = {
      description = "Reminders that will not be delivered: refused by WhatsApp, or dead-lettered after retries."
      filter      = "(jsonPayload.message=\"reminder failed\" OR (jsonPayload.message=\"dead letter\" AND jsonPayload.queue=\"sendReminder\"))"
      labels      = {}
    }
    payment_mismatch = {
      description = "Gateway confirmed a payment whose amount differs from the deposit."
      filter      = "jsonPayload.message=\"payment amount mismatch\""
      labels      = {}
    }
    signature_rejected = {
      description = "Webhook or voice requests refused because of a bad or missing signature, by message."
      filter      = "(jsonPayload.message=\"webhook signature rejected\" OR jsonPayload.message=\"payment webhook signature rejected\" OR jsonPayload.message=\"voice request signature rejected\")"
      labels      = { source = "EXTRACT(jsonPayload.message)" }
    }
    rate_limited = {
      description = "api commands refused by the per-user rate limit, by command."
      filter      = "jsonPayload.message=\"rate limited\""
      labels      = { command = "EXTRACT(jsonPayload.command)" }
    }
    function_errors = {
      description = "ERROR (and worse) log entries of the functions, by service."
      filter      = "severity>=ERROR"
      labels      = { service = "EXTRACT(resource.labels.service_name)" }
    }
  }
}

resource "google_logging_metric" "counter" {
  for_each    = local.log_metrics
  name        = "rdvia/${each.key}"
  description = each.value.description
  filter      = "${local.log_base}${each.value.filter}"

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"

    dynamic "labels" {
      for_each = each.value.labels
      content {
        key        = labels.key
        value_type = "STRING"
      }
    }
  }

  label_extractors = each.value.labels

  depends_on = [google_project_service.apis]
}

locals {
  metric_type = { for k, m in google_logging_metric.counter : k => "logging.googleapis.com/user/${m.name}" }
}
