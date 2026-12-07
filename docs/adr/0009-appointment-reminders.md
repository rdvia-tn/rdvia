---
status: accepted
date: 2026-12-07
decision-makers: [Rdvia tech lead]
---

# Appointment reminders: planned documents, a dispatcher sweep, approved templates only

## Context and problem statement

Reminders are the main lever against no-shows. They are business-initiated WhatsApp messages, so outside the 24-hour customer-service window only pre-approved templates may be sent, and only to clients who opted in to messages from the business. Appointments are booked weeks ahead and are often moved or cancelled. Cloud Tasks cannot schedule a task more than 30 days ahead ([quotas](https://cloud.google.com/tasks/docs/quotas)), and a queued task cannot be updated in place.

## Decision drivers

- Never send a reminder for a cancelled or moved appointment, never send twice.
- Works for any booking horizon (up to `maxDaysAhead`, 365 days).
- Consent and the template rule live in the domain (CLAUDE.md), not in the adapter.
- Cheap: a few scheduler jobs, no per-reminder infrastructure.

## Considered options

1. One Cloud Task per reminder, created at booking, deleted on cancel and recreated on move.
2. Reminder documents plus a scheduled sweep that queues tasks shortly before they are due. **Chosen.**
3. Sweep that sends directly (no tasks).

## Decision outcome

**Option 2.** `businesses/{b}/reminders/{appointmentId}_{offsetMin}` is written when an appointment is booked or moved (`scheduleReminders`), one per offset in `settings.reminderOffsetsMin` (default 24 h and 2 h, at most 3, chosen in the dashboard). Offsets due less than 15 minutes after the booking are not created. Leaving an active status cancels open reminders.

The `sweep` function (`onSchedule`, every 5 minutes, `Africa/Tunis`) queries reminders `scheduled` and due within 10 minutes (collection-group index `status, dueAt`), enqueues a `sendReminder` task at the due time with a deterministic task id (hash of business, reminder and due time; duplicate enqueues are ignored), then marks the reminder `queued` with a `lastUpdateTime` precondition. A reminder found more than 30 minutes late (sweep outage) is skipped as `late`.

`sendReminder` re-reads everything and only sends if the reminder is still `queued` with the same due time, the appointment is `confirmed` and still starts at that time, the client has a phone number and WhatsApp consent, and the business has a linked number and a configured template. Otherwise it records a skip reason (category only). It sends the template `REMINDER_TEMPLATE` in the client's language with five body parameters (client name, business, service, local day, local time), with a message id derived from the reminder and due time, so a retried task does not send twice. Retryable provider errors are retried (5 attempts); the last attempt writes a dead letter and marks the reminder `failed`.

**Consent.** The agent asks once, naming the business, whether the client wants WhatsApp reminders, and books either way (`create_booking.reminders_opt_in` → `client.consent.whatsapp`, with time and channel). Dashboard bookings record the checkbox as before.

### Consequences

- Good: moves and cancellations need no task deletion; stale tasks are harmless no-ops.
- Good: any horizon works; at most one task per reminder exists, created minutes before it is due.
- Bad: the sweep adds up to 5 minutes of latency to dispatch (tasks are still scheduled at the exact due time) and costs one Cloud Scheduler job ([pricing](https://cloud.google.com/scheduler/pricing)).
- Manual: the `appointment_reminder` template (fr, ar, en; utility category) must be created in WhatsApp Manager and approved by Meta before reminders are sent. Whether Meta classifies it as utility is Meta's decision ([template categories](https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates)).
