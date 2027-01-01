variable "environment" {
  description = "Short environment name, as in the main module: staging or prod."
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
  description = "Region of the Cloud Functions (FUNCTIONS_REGION in @rdvia/shared) and of the image repository."
  type        = string
  default     = "europe-west1"
}

variable "state_bucket" {
  description = "Name of the bucket to create for the main module's state (TF_STATE_BUCKET in GitHub). Bucket names are global: start with the project id. Not the bucket that holds this module's own state."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9_-]{1,61}[a-z0-9]$", var.state_bucket))
    error_message = "state_bucket: 3 to 63 lowercase letters, digits, dashes or underscores."
  }
}

variable "state_bucket_location" {
  description = "Location of the state bucket. It cannot change."
  type        = string
  default     = "EU"
}

# GitHub's numeric ids never change and are never reused; names can be renamed and taken over
# (https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines).
# Read them with: gh api repos/rdvia-tn/rdvia --jq '.id, .owner.id'
variable "github_repository_id" {
  description = "Numeric id of the GitHub repository whose workflows may sign in."
  type        = string
  default     = "1484861381" # rdvia-tn/rdvia
  validation {
    condition     = can(regex("^[0-9]+$", var.github_repository_id))
    error_message = "github_repository_id is the numeric id, not the name."
  }
}

variable "github_owner_id" {
  description = "Numeric id of the GitHub organization that owns the repository."
  type        = string
  default     = "367409625" # rdvia-tn
  validation {
    condition     = can(regex("^[0-9]+$", var.github_owner_id))
    error_message = "github_owner_id is the numeric id, not the name."
  }
}

variable "billing_account_id" {
  description = "Billing account id (XXXXXX-XXXXXX-XXXXXX). Lets the Terraform account manage the budget from CI. It can then manage every budget of that account. Empty skips it: the budget is then only applied by hand."
  type        = string
  default     = ""
  sensitive   = true
}

variable "adopt_existing" {
  description = "Import the identity pool `github`, its provider `rdvia` and the account `operator-admin` instead of creating them. True for rdvia-b824f, where they already exist; false for a new project."
  type        = bool
  default     = false
}
