output "dashboard_id" {
  description = "Cloud Monitoring dashboard of this environment."
  value       = google_monitoring_dashboard.overview.id
}

output "slo_names" {
  description = "Full resource names of the SLOs."
  value       = { for k, s in local.slos : k => s.name }
}

output "uptime_check_ids" {
  description = "Uptime check ids by target."
  value       = { for k, c in google_monitoring_uptime_check_config.health : k => c.uptime_check_id }
}

output "log_metrics" {
  description = "Metric types of the log-based counters."
  value       = local.metric_type
}
