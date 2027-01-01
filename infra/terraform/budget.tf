# Monthly budget for this project. A budget only notifies; it never caps spend
# (https://cloud.google.com/billing/docs/how-to/budgets).
resource "google_billing_budget" "monthly" {
  count           = nonsensitive(var.billing_account_id == "") ? 0 : 1
  billing_account = var.billing_account_id
  display_name    = "${local.name} monthly"

  budget_filter {
    projects = ["projects/${data.google_project.this.number}"]
  }

  amount {
    specified_amount {
      currency_code = var.budget_currency == "" ? null : var.budget_currency
      units         = tostring(var.monthly_budget)
    }
  }

  threshold_rules {
    threshold_percent = 0.5
  }
  threshold_rules {
    threshold_percent = 0.9
  }
  threshold_rules {
    threshold_percent = 1.0
    spend_basis       = "FORECASTED_SPEND"
  }

  all_updates_rule {
    monitoring_notification_channels = local.notification_chans
    # Billing admins keep getting the default emails.
    disable_default_iam_recipients = false
  }

  depends_on = [google_project_service.apis]
}
