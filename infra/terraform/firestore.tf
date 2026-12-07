# The (default) database was created by Firebase. Terraform adopts it to turn on point-in-time recovery and delete
# protection; it must never replace or delete it.
import {
  to = google_firestore_database.default
  id = "projects/${var.project_id}/databases/(default)"
}

resource "google_firestore_database" "default" {
  name        = "(default)"
  location_id = var.firestore_location
  type        = "FIRESTORE_NATIVE"

  point_in_time_recovery_enablement = var.enable_pitr ? "POINT_IN_TIME_RECOVERY_ENABLED" : "POINT_IN_TIME_RECOVERY_DISABLED"
  delete_protection_state           = "DELETE_PROTECTION_ENABLED"
  # Removing the resource from Terraform leaves the database alone.
  deletion_policy = "ABANDON"

  lifecycle {
    prevent_destroy = true
    # Set by Firebase at creation; changing either forces a new database.
    ignore_changes = [location_id, type, concurrency_mode, app_engine_integration_mode]
  }

  depends_on = [google_project_service.apis]
}

# Backups are full copies, restorable into a new database (docs/runbooks/restore.md).
resource "google_firestore_backup_schedule" "daily" {
  count     = var.daily_backup_retention_days > 0 ? 1 : 0
  database  = google_firestore_database.default.name
  retention = "${var.daily_backup_retention_days * 86400}s"
  daily_recurrence {}
}

resource "google_firestore_backup_schedule" "weekly" {
  count     = var.weekly_backup_retention_days > 0 ? 1 : 0
  database  = google_firestore_database.default.name
  retention = "${var.weekly_backup_retention_days * 86400}s"
  weekly_recurrence {
    day = "SUNDAY"
  }
}

# Retention (privacy: store the minimum). The functions set `expireAt` on every document of these collection groups;
# a TTL policy deletes it after that time, usually within 24 hours (https://firebase.google.com/docs/firestore/ttl).
resource "google_firestore_field" "ttl" {
  for_each   = var.ttl_collection_groups
  database   = google_firestore_database.default.name
  collection = each.value
  field      = "expireAt"

  ttl_config {}
  # No single-field indexes on a timestamp nothing queries: avoids write hotspots and index storage.
  index_config {}
}
