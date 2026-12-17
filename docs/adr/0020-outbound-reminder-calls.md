---
status: proposed
date: 2026-12-17
decision-makers: [Rdvia tech lead, product]
---

# Outbound reminder calls: one AI call to clients who gave call permission and did not answer the reminder

## Context and problem statement

Reminders go out as WhatsApp templates 24 hours and 2 hours before an appointment (ADR-0009). Some clients never read them, and a no-show costs the business the slot. The voice worker already answers calls (ADR-0011), so the AI could also call a client who did not react to the reminder.

Should Rdvia place outbound reminder calls, to whom, at what cost, and under which permission and consent rules? This ADR is design only; implementation comes in later issues.

## Decision drivers

- Fewer no-shows without annoying clients: WhatsApp revokes call permission after repeated unanswered calls, and a poor calling quality rating can pause the number.
- Only documented WhatsApp behaviour, with links (CLAUDE.md).
- Cost per call must be small and predictable for small businesses.
- Privacy (Law 2004-63): record consent, store the minimum, no recording without settled consent (#50).
- Same agent, tools and tenancy as chat and inbound calls (ADR-0007, ADR-0008, ADR-0011).

## What WhatsApp allows (official docs, checked 2026-12-17)

- **Availability.** Business-initiated calling is available wherever Cloud API is, except the United States, Canada, Egypt, Vietnam and Nigeria; Tunisia is not excluded. Calling needs a messaging limit of at least 2,000 unique recipients (not for test numbers), and the `calls` webhook field ([Calling API](https://developers.facebook.com/docs/whatsapp/cloud-api/calling)).
- **Permission first.** "Before you can call a WhatsApp user, you must obtain their permission to do so." Without it the call fails with error `138006` ([business-initiated calls](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/business-initiated-calls)). Permission is granted by ([user call permissions](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/user-call-permissions)):
  - a **call permission request**, free form inside the customer service window or as a `call_permission_request` template outside it; the client picks temporary or permanent;
  - a call from the client to the business (temporary, if callback permission is on);
  - the business profile (permanent).
- **Permission limits.** Temporary permission lasts 7 days; permanent does not expire. At most 1 request per 24 hours and 2 per 7 days per client, reset by any connected call. After 2 unanswered calls in a row the client is asked to reconsider; **after 4 the permission is revoked automatically**. The client can revoke at any time. No webhook is sent when a temporary permission expires: read its `expiration_timestamp` or the call permission state endpoint.
- **Call limits.** Up to 100 connected calls per 24 hours per business number and client. Meta rates calling quality daily over 7 days; on `RED` the number is at risk of being paused ([business-initiated calls](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/business-initiated-calls)).
- **Placing a call.** The business sends `POST /<PHONE_NUMBER_ID>/calls` with `action: "connect"` and an SDP **offer**; Meta returns the SDP answer in a `connect` webhook, then status webhooks (`RINGING`, `ACCEPTED`, `REJECTED`). An unanswered call ends as `COMPLETED` with no duration.
- **Price.** Business-initiated calls are billed on duration in **6-second pulses**, rounded up (a 56 s call is 10 pulses), at the rate of the called number's market, with monthly volume tiers. Call permission request messages are charged at messaging rates. User-initiated calls are free ([calling pricing](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/pricing)). Tunisia is in the **"Rest of Africa"** market ([pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)); its per-minute rate is only in Meta's downloadable rate cards, not on the pages, and must be read there before this ADR is accepted.

## Considered options

- **A. No outbound calls.** Text reminders only; unconfirmed appointments are flagged in the inbox for the team to call from their own phone.
- **B. One AI call, only with permission, only when the reminder got no reply** (chosen).
- **C. AI calls to every client before every appointment.**
- **D. Outbound calls over the phone network** (Twilio or a Tunisian SIP trunk).

## Decision outcome

Chosen option: "B", because it reaches the clients text reminders miss, stays inside WhatsApp's permission and quality rules, and costs one short call only where it is likely to save a slot. Clients without call permission fall back to option A.

**Who is called.** A client is called once, never twice, when all of these hold:

- the business turned outbound calls on (`settings.voice.outboundCalls`, off by default) and its plan includes voice (`features.voice`, ADR-0015) and is not suspended;
- the appointment is `confirmed`, its 24-hour reminder was sent, and the client has not confirmed, cancelled or moved it 3 hours later. This needs the confirmed state of #30;
- the client has a call permission that Meta still reports as granted (call permission state endpoint, checked right before dialing);
- it is between 09:00 and 20:00 in the business's timezone, and the appointment is still more than 2 hours ahead.

Everyone else who did not confirm is flagged in the inbox (`needsAttention`), as in option A.

**Permission and consent.**

- The agent asks for call permission once, when it books, and only if the business has outbound calls on. It uses the free-form call permission request, since the booking conversation has the window open. No template requests, so no permission request is ever sent out of the blue.
- The client's answer (from the permission webhook) is recorded on the client as `consent.calls` (granted, permanent or temporary, time, channel), like `consent.whatsapp` (ADR-0009). A revoke or an automatic revoke clears it.
- **Outbound calls are never recorded** until counsel has answered #50.

**The call.**

- One attempt; no retry. An unanswered call counts toward the 4 that revoke permission, so the next appointment falls back to the inbox flag.
- The voice worker gains an outbound mode: it creates the SDP offer and places the call; the `connect` webhook with Meta's SDP answer goes through `whatsappWebhook` and `forwardCall` (ADR-0011) to the worker.
- Each turn runs in `voiceAgent` with an outbound reminder context: say who is calling and why, then confirm, cancel or move the appointment with the existing tools. The outcome is recorded on the appointment as for a reply to the reminder (#30).
- A `CALLING_TIER_UPDATE` restriction or a `RED` quality rating stops outbound calls for that number until the team turns them on again.

**Cost per call** (to fill in from Meta's USD calling rate card for "Rest of Africa" before acceptance):

| Item               | Per answered call of 60 s    | Notes                                                           |
| ------------------ | ---------------------------- | --------------------------------------------------------------- |
| WhatsApp call      | 10 pulses × rate per pulse   | `rate per pulse` = rate per minute / 10                         |
| Speech (STT + TTS) | as for inbound calls         | ADR-0011, Google STT V2 and TTS                                 |
| Agent turns        | 2 to 4 model calls           | `pnpm --filter @rdvia/agent eval` reports tokens per turn (#33) |
| Permission request | 1 message at messaging rates | once per client, at booking                                     |

An unanswered call has no duration; we expect no call charge for it, to be confirmed on the first invoice.

### Consequences

- Good, because only clients who said yes are called, once, and only when the text reminder failed.
- Good, because nothing new on the agent side: same prompt rules, tools and tenancy as inbound calls.
- Good, because the cost is bounded: at most one call per appointment, and only for a subset of clients.
- Bad, because it depends on four things that are not done: reminder confirmation (#30), the voice worker deployed (#37), the 2,000 messaging-limit prerequisite on a real number (#47), and counsel's answer on recording (#50).
- Bad, because many clients will not grant permission, so the inbox flag stays the main fallback.
- Bad, because Arabic TTS speaks MSA, not Derja (ADR-0011), which may sound stiff on a call the client did not start.
- Bad, because the worker needs an outbound mode (creating the SDP offer, placing the call), which is new code on the VM.

### Confirmation

- Product answers the open questions below and the rate is read from Meta's rate card; then this ADR moves to `accepted`.
- Implementation issues are opened (permission request and `consent.calls` with rules tests, eligibility in the sweep, worker outbound mode, outbound turn context, settings toggle with en/fr/ar strings), each with integration tests on the emulators.
- `docs/privacy/processing-register.md` gets the call permission in the same PR that stores it.

## Pros and cons of the options

### A. No outbound calls

- Good, because it costs nothing and needs no new code beyond #30.
- Bad, because the team has to make the calls, which small businesses often skip.

### B. One AI call with permission, after no reply

- Good, because it targets the clients most likely to miss, inside WhatsApp's rules.
- Bad, because of the dependencies and the permission rate listed above.

### C. AI calls to every client

- Good, because it reaches everyone with permission.
- Bad, because most calls are unneeded: they cost money, annoy clients who already confirmed, and unanswered ones revoke permission and hurt the quality rating.

### D. Phone network calls

- Good, because no WhatsApp permission is needed.
- Bad, because Twilio's Tunisia prices are high (ADR-0011), a SIP trunk is not priced yet, and a cold call from an unknown number needs its own consent under Law 2004-63.

## Open questions for product

1. Is outbound calling a plan feature of its own, or part of `features.voice`?
2. Only for appointments with a deposit or a long service, or for any appointment?
3. Is "no reply 3 hours after the 24-hour reminder" the right trigger, and is 09:00 to 20:00 the right calling window?
4. Should the agent ask for permanent or temporary permission by default?

## More information

- Meta: [Calling API](https://developers.facebook.com/docs/whatsapp/cloud-api/calling), [business-initiated calls](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/business-initiated-calls), [user call permissions](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/user-call-permissions), [calling pricing](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/pricing), [messaging pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing).
- Related: ADR-0009 (reminders), ADR-0011 (voice), ADR-0015 (plans), #30 (reminder confirmation), #37 (voice deploy), #47 (WABA and number), #50 (recording consent).
- Revisit when Meta changes the permission or pricing rules, or when a Derja TTS voice is available.
