resource "google_monitoring_dashboard" "overview" {
  dashboard_json = templatefile("${path.module}/dashboards/overview.json.tftpl", {
    environment               = var.environment
    latency_threshold_ms      = var.webhook_latency_threshold_ms
    webhook_latency_filter    = google_monitoring_slo.webhook_latency.request_based_sli[0].distribution_cut[0].distribution_filter
    request_count_filter      = "metric.type=\"run.googleapis.com/request_count\" AND ${local.run_resource}"
    instance_count_filter     = "metric.type=\"run.googleapis.com/container/instance_count\" AND ${local.run_resource}"
    reminders_sent_filter     = "metric.type=\"${local.metric_type["reminders_sent"]}\" AND ${local.run_resource}"
    reminders_failed_filter   = "metric.type=\"${local.metric_type["reminders_failed"]}\" AND ${local.run_resource}"
    dead_letters_filter       = "metric.type=\"${local.metric_type["dead_letters"]}\" AND ${local.run_resource}"
    function_errors_filter    = "metric.type=\"${local.metric_type["function_errors"]}\" AND ${local.run_resource}"
    signature_rejected_filter = "metric.type=\"${local.metric_type["signature_rejected"]}\" AND ${local.run_resource}"
    rate_limited_filter       = "metric.type=\"${local.metric_type["rate_limited"]}\" AND ${local.run_resource}"
  })

  depends_on = [google_project_service.apis]
}
