# @rdvia/calendar

Calendar sync for owners who want their appointments in Google Calendar (ADR-0024). **Not enabled yet**: this package
holds the rule for what an event contains and the interface a calendar provider implements. The sync logic is
`syncAppointment` in `services/functions/src/domain/calendar.ts`. The Google adapter, the task that calls the sync and
the Settings card come in later PRs.

- `CalendarProvider`: `upsertEvent` (create the event with this id, or replace it) and `deleteEvent` (a missing event
  is a success). Both must be safe to repeat, because the sync task is retried. An answer is `{ ok: true }` or
  `{ ok: false, retryable, code }`, with no event titles or client data.

- `appointmentToEvent(appointment)`: the event to write for one appointment: title `<service> · <client>` (the
  service alone when the client was deleted or has no name), start and end with the business's timezone, and our
  appointment id, business id and status in the event's private properties.
  - **Privacy:** the input type has no phone number, e-mail or reason category, so none of them can reach the owner's
    calendar. The client's name comes from WhatsApp and is not trusted: it is cut down to one line without control
    characters.
  - **Bad input:** an appointment that ends when it starts or before, a time that is not a date, or an unknown timezone
    throws `RangeError`. The sync treats it as a permanent failure.
  - `status` is left out of the event on purpose: Google's reference lists it as a string, and the sync deletes the
    event of a cancelled appointment instead.

Fields follow Google's
[Events reference](https://developers.google.com/workspace/calendar/api/v3/reference/events) and
[extended properties](https://developers.google.com/workspace/calendar/api/guides/extended-properties).
