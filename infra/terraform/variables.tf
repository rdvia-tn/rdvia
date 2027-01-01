variable "environment" {
  description = "Short environment name used in display names and labels: staging or prod."
  type        = string
  validation {
    condition     = contains(["staging", "prod"], var.environment)
    error_message = "environment must be staging or prod."
  }
}

variable "project_id" {
  description = "Firebase / Google Cloud project id of this environment."
  type        = string
}

variable "region" {
  description = "Region of the Cloud Functions (FUNCTIONS_REGION in @rdvia/shared)."
  type        = string
  default     = "europe-west1"
}

variable "firestore_location" {
  description = "Location of the existing (default) Firestore database, exactly as the console shows it (eur3 on rdvia-b824f; europe-west1 for a new project, as in firebase.json). It cannot change: a different value is ignored, never applied."
  type        = string
}

variable "alert_emails" {
  description = "Addresses that receive alerts and budget notices. Keep them in the untracked tfvars file, not in the repo."
  type        = list(string)
  sensitive   = true
  default     = []
}

variable "enable_pitr" {
  description = "Firestore point-in-time recovery (7 days of versions, billed as storage)."
  type        = bool
  default     = true
}

variable "daily_backup_retention_days" {
  description = "How long daily Firestore backups are kept. 0 disables them."
  type        = number
  default     = 7
  validation {
    condition     = var.daily_backup_retention_days >= 0 && var.daily_backup_retention_days <= 98
    error_message = "Firestore keeps backups for at most 14 weeks (98 days)."
  }
}

variable "weekly_backup_retention_days" {
  description = "How long weekly (Sunday) Firestore backups are kept. 0 disables them."
  type        = number
  default     = 56
  validation {
    condition     = var.weekly_backup_retention_days >= 0 && var.weekly_backup_retention_days <= 98
    error_message = "Firestore keeps backups for at most 14 weeks (98 days)."
  }
}

variable "ttl_collection_groups" {
  description = "Collection groups whose `expireAt` field is a TTL field (documents are deleted after that time)."
  type        = set(string)
  default = [
    "messages",
    "webhookEvents",
    "providerMessages",
    "paymentEvents",
    "calls",
    "voiceCalls",
    "voiceNonces",
    "pushEvents",
    "pushTickets",
    "deadLetters",
    "auditLog",
    "rateLimits",
    "supportAccess",
    "operatorAudit",
  ]
}

variable "webhook_latency_threshold_ms" {
  description = "A webhook request faster than this counts as good for the latency SLO (docs/architecture.md: p95 < 2 s)."
  type        = number
  default     = 2000
}

variable "webhook_latency_goal" {
  description = "Share of webhook requests that must be faster than the threshold over the SLO period."
  type        = number
  default     = 0.95
}

variable "reminder_delivery_goal" {
  description = "Share of reminders that must be sent on time (within 5 minutes of their due time) over the SLO period."
  type        = number
  default     = 0.99
}

variable "slo_period_days" {
  description = "Rolling period of the SLOs."
  type        = number
  default     = 28
}

variable "voice_worker_host" {
  description = "Public HTTPS host of the voice worker (services/voice) for an uptime check on /health. Empty skips the check."
  type        = string
  default     = ""
}

variable "billing_account_id" {
  description = "Billing account id (XXXXXX-XXXXXX-XXXXXX) for the monthly budget. Empty skips the budget. Needs Billing Account Costs Manager on that account."
  type        = string
  sensitive   = true
  default     = ""
}

variable "monthly_budget" {
  description = "Monthly budget amount, in budget_currency, for this project."
  type        = number
  default     = 50
}

variable "budget_currency" {
  description = "ISO 4217 currency of the budget. Empty uses the billing account's currency; if set it must match it."
  type        = string
  default     = ""
}
