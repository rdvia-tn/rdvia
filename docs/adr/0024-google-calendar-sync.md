---
status: proposed
date: 2026-12-19
decision-makers: [Rdvia tech lead (to accept), backend owner (to review)]
---

# Google Calendar sync: one way first, narrow scopes, background tasks, free/busy only for the agent

## Context and problem statement

Owners of small businesses already live in Google Calendar. Today their Rdvia appointments exist only in the Rdvia agenda, and their Google Calendar knows nothing about them: they can double-book themselves in Google, and the receptionist agent cannot know that a staff member is busy elsewhere.

How do we connect an owner's Google Calendar without breaking our rules: the LLM never writes outside our own tools, a business's data is never mixed with another's, the minimum of personal data leaves our database, and every third-party detail is checked in the official docs?

## Decision drivers

- Smallest slice that is useful and can be tested without a real Google account.
- Narrowest Google permission that works: Google tells apps to pick the most narrowly focused scope and to avoid scopes they do not need ([Choose Google Calendar API scopes](https://developers.google.com/workspace/calendar/api/auth)).
- The model must not read the owner's other events: event titles are free text and an injection path (ADR-0008 treats client text as untrusted, and the same goes for text from a calendar).
- A calendar outage must never stop bookings.
- Privacy (Law 2004-63): store and send the minimum; Google becomes a processor (`docs/privacy/processing-register.md`).

## Considered options

- **One-way push first (Rdvia to Google), then busy times, then two-way sync** (chosen)
- Two-way sync from the start
- A read-only calendar feed (an iCalendar address the owner subscribes to)
- No integration

## Decision outcome

Chosen option: **three phases, each its own PR.**

1. **Push (Rdvia to Google).** When an appointment is booked, moved or cancelled, a background task creates, updates or deletes the event in the owner's calendar. The model is not involved: booking and cancelling stay in the domain functions, and the sync runs after them as a task with retries, backoff and a dead letter, like reminders (ADR-0009). The event id is derived from the appointment (SHA-256 of `businessId/appointmentId`, which only uses characters Google accepts in an id chosen by the client), so the sync needs no mapping collection: a retry writes the same id and replaces the event instead of adding a second one. Our appointment id is also written in the event's private extended properties ([Extended properties](https://developers.google.com/workspace/calendar/api/guides/extended-properties)), so an event can be found again by a search. The logic is `syncAppointment` in `services/functions/src/domain/calendar.ts`: a cancelled appointment, or one that no longer exists, has its event deleted; every other status keeps the event; a temporary provider failure throws `RetryableError` for the task queue; a permanent one (for example the owner removed Rdvia's access) returns `failed` and is not retried.
2. **Busy times (Google to the agent).** `check_availability` also treats the owner's busy time as blocked, using free/busy only. The tool result carries start and end times, never titles or details. If Google is unavailable, availability falls back to Rdvia's own schedule and the conversation can be handed to the team.
3. **Two-way sync.** Changes made in Google come back through push notifications to an HTTPS address we give Google. A notification only says that something changed: we then list the changes with a sync token and run a full sync if Google answers 410. Channels expire and are not renewed automatically, so a scheduled task renews them before they end ([Push notifications](https://developers.google.com/workspace/calendar/api/guides/push)). Notifications carry our token in `X-Goog-Channel-Token`, which we check first, like every other webhook (signature first, then idempotency).

**What an event contains** (this PR, `@rdvia/calendar`, `appointmentToEvent`): the title `<service> · <client name>` (the service alone when the client was deleted or has no name), start and end with the business's timezone, and our appointment id, business id and status in the private properties. **Never** the phone number, the e-mail or the reason category: the function's input type does not have them. The client's name comes from WhatsApp and is not trusted: it is cut to one line without control characters. An appointment that cannot be a valid event (it ends when it starts or before, a time that is not a date, an unknown timezone) throws `RangeError` and the sync records a permanent failure instead of retrying. `status` is not set on the event: Google's reference lists it as a string and the sync deletes the event of a cancelled appointment instead.

**Scopes.** Start with `calendar.events` (write the events Rdvia creates) and, for phase 2, `calendar.events.freebusy`. Whether `calendar.app.created`, a narrower scope that appears in Google's list of targeted scopes, would let Rdvia work in its own calendar only has to be read on its page before we rely on it ([OAuth scopes](https://developers.google.com/identity/protocols/oauth2/scopes)).

**Ports.** `@rdvia/calendar` holds the pure rules and, later, a `CalendarProvider` interface with a fake for tests and one adapter behind it (ADR-0004). No Google SDK outside the adapter.

### Consequences

- Good: phase 1 gives owners the visible benefit with the smallest permission and no new way for the model to act.
- Good: the first slice (`appointmentToEvent`) is pure and tested, so the privacy rule is checked from the start.
- Good: each phase can be released, or stopped, on its own.
- Bad: before phase 3, an event moved in Google does not move the appointment in Rdvia. The owner has to keep moving appointments in Rdvia.
- Bad: Google's review of apps that use sensitive scopes is slow. The docs say it can take up to 10 days and ask for a justification and a demo video; apps still in testing or used inside one Workspace organization are exempt ([Sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)). Pilot businesses are outside users, so we need the review before the pilot.
- Bad: a new processor (Google Calendar) and calendars that other people may see: the register and its open questions are updated in this PR.

## Open questions (not decided here)

- **OAuth client and consent screen.** Someone must create them in Google Cloud. Until then only a fake provider can be tested, not real Google. Creating them is an infra action to ask the lead about.
- **Where the owner's refresh token lives.** Secret Manager or Firestore (encrypted)? To decide with the backend owner before phase 1 ships.
- **Who connects:** the owner for the whole business, or each staff member for their own calendar (the agent's availability is per staff member).
- **Not verified in the docs yet:** the quota numbers, how a second insert with the same client-chosen event id behaves (the sync relies on `upsertEvent` being repeatable, and on an id being usable again after its event was deleted: the adapter must be checked against Google before it ships), the longest life of a notification channel, and whether `calendar.events` and `calendar.events.freebusy` are classed as sensitive (the Cloud Console consent screen marks them).
- **What the owner sees on a deposit-pending appointment.** The event carries `rdviaStatus` in the private properties only.

## More information

- Related: ADR-0004 (provider interfaces), ADR-0008 (receptionist agent), ADR-0009 (reminder tasks), ADR-0017 (Google sign-in). Calendar access is a separate consent that we ask for on its own, and signing in with Google does not grant it.
- Google references: [Events](https://developers.google.com/workspace/calendar/api/v3/reference/events), [Freebusy: query](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query), [Events: watch](https://developers.google.com/workspace/calendar/api/v3/reference/events/watch).
