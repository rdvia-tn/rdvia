# Runbook: onboard a pilot business

Steps to take one business from sign-up to live: its WhatsApp number answered by the assistant, and reminders sent. ADR-0014 explains the choices. Use `<project>` for the Firebase project id (staging first, then prod) and `<businessId>` for the business.

Each step says who does it. **Ask the tech lead first** where marked: that step costs money, touches production or can't be undone.

Meta's flows and limits change often. The steps link to Meta's docs: read them again before each pilot and don't rely on this page alone.

## 0. Before the first pilot (once)

- **Privacy.** Get counsel's answers to the open questions in `docs/privacy/processing-register.md`, and file the INPDP declaration. A pilot business processes its own clients' data and Rdvia is its processor, so give it the processor terms.
- **Environments.** Staging and prod are deployed and their smoke tests pass (`pnpm --filter @rdvia/infra smoke -- --project <project>`). Monitoring is applied from `infra/terraform`, and the alerts reach someone ([alerts runbook](alerts.md)).
- **Meta app.** One Meta app and one WhatsApp Business Account (WABA) per environment, with the webhook configured (infra/README.md, "WhatsApp setup", steps 1–6).
- **Reminder template.** Check the templates, then submit them ([section 2](#2-message-templates-once-per-waba)).

## 1. Dry run on staging

Do the whole runbook on staging once with a test number and a test business before the first real pilot. Repeat after any change to the steps.

## 2. Message templates (once per WABA)

Outside the 24-hour customer-service window, WhatsApp only lets a business send approved templates. Rdvia's reminders use `appointment_reminder` in French, Arabic and English, defined in `infra/whatsapp/templates.json`. The parameter order must match `services/functions/src/domain/reminders.ts`, and a test checks this.

```bash
# read only: status of every template and language
WHATSAPP_ACCESS_TOKEN=… pnpm --filter @rdvia/infra whatsapp-templates -- --waba <WABA id>
# submit the MISSING ones for review (ask first on the prod WABA)
WHATSAPP_ACCESS_TOKEN=… pnpm --filter @rdvia/infra whatsapp-templates -- --waba <WABA id> --submit --yes
```

- The token is a system user access token with `whatsapp_business_management`. Pass it as an environment variable, never as an argument, and don't save it to a file in the repo.
- The script exits 1 until every language is `APPROVED`. Meta reviews each language separately ([templates](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview), [template API](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-account/message-template-api)).
- If a template is `REJECTED`, the script prints the reason. Edit the text in `templates.json`, open a PR, then fix the template in WhatsApp Manager. The script never edits or deletes a template.
- If Meta changed the category, the script says so. Review it in WhatsApp Manager. Rdvia sends the reminder as a utility message.
- The template name the functions send is `REMINDER_TEMPLATE` (default `appointment_reminder`).

## 3. The business's WhatsApp number (business + Rdvia)

The business needs a number that can receive an SMS or a voice call for verification. **Ask first**, because it costs money and can't be undone: a number that is in use on the WhatsApp or WhatsApp Business app has to be moved to the Cloud API, and Meta's docs describe what the business loses when it moves.

1. **Add the number** to the WABA in WhatsApp Manager, with the display name the business wants. Meta reviews the display name ([phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers)).
2. **Verify** it with the code sent by SMS or voice call. Meta limits how many codes can be requested, so don't retry in a loop.
3. **Register** it for the Cloud API with a 6-digit two-step verification PIN. The business keeps the PIN, not Rdvia:
   ```bash
   curl -X POST "https://graph.facebook.com/<version>/<PHONE_NUMBER_ID>/register" \
     -H "Authorization: Bearer $WHATSAPP_ACCESS_TOKEN" -H "Content-Type: application/json" \
     -d '{"messaging_product":"whatsapp","pin":"<6 digits>"}'
   ```
   ([register a number](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration)).
4. **Webhook.** The number's messages reach Rdvia through the app's webhook subscription (`messages` field), which is configured in the App Dashboard. This runbook doesn't script any per-WABA subscription endpoint, because its details weren't confirmed against Meta's docs. Follow the [webhook setup guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint) and check with a test message (step 7).
5. **Calls (optional).** Turn on WhatsApp calling for the number only if the business uses voice ([voice deploy](../voice-deploy.md)).

## 4. Owner account and onboarding (business)

1. The owner signs up on the dashboard and creates the business. Onboarding covers services, staff and opening hours, and the timezone is `Africa/Tunis`.
2. Reminders are set under Settings. Offsets default to the day before and 2 hours before. A deposit is needed only if the business wants one, and then Flouci has to be set up (infra/README.md, "Reminders and deposits setup").
3. Staff accept their invitations. The owner can turn on push in the mobile app.

4. Billing (ADR-0015): the business starts on a 14-day free trial with every feature. For a pilot that should stay free longer, an operator extends the trial from the dashboard's `/operator` page (`billing.extendTrial`, up to 90 days at a time).

## 5. Link the number (Rdvia, writes to `<project>`)

```bash
GOOGLE_APPLICATION_CREDENTIALS=… FIREBASE_PROJECT_ID=<project> \
  pnpm --filter @rdvia/infra link-whatsapp <businessId> <PHONE_NUMBER_ID> <+216…> --yes
```

## 6. Readiness check (read only)

```bash
GOOGLE_APPLICATION_CREDENTIALS=… WHATSAPP_ACCESS_TOKEN=… \
  pnpm --filter @rdvia/infra pilot-readiness -- --project <project> --business <businessId> --waba <WABA id>
```

The script prints `ok`, `warn` or `FAIL` for each check and exits 1 when a `FAIL` remains. It checks:

- the business: onboarding finished, an active service, someone who can be booked, opening hours, and the owner role in the owner's sign-in;
- the number: linked and routed to this business, `CONNECTED`, verified, with an approved display name and a quality rating that isn't red;
- reminders: on, and the template approved in every language.

It prints no phone numbers or names. Without `--waba` it skips the Meta checks and prints a warning.

## 7. Test conversation (Rdvia + business)

From a phone that isn't the business's:

1. Send "Bonjour, je voudrais un rendez-vous". The assistant answers and offers slots. Book one.
2. The booking appears in the dashboard agenda, and a push reaches the owner if push is on.
3. Ask for a person ("je veux parler à quelqu'un"). The conversation is flagged in the inbox. Answer it from the dashboard.
4. Cancel the test booking, or delete the test client in the dashboard (Clients → Delete).
5. In Logs Explorer, check that the requests carry a `correlationId` and that no phone number or message text appears.

## 8. Go live on prod (ask first)

Repeat steps 3–7 on prod, using the prod WABA, project and dashboard. Tell the business that the assistant now answers, how to take a conversation over, and who to call on our side.

## 9. First week

- Each day, look at the dashboard (`Rdvia prod: overview`) for reminder delivery on time, dead letters and errors. Look at the inbox's flagged conversations with the owner.
- Look at the template and number quality in WhatsApp Manager. A drop in quality can pause a template.
- Collect the owner's feedback, plus any wrong answers by the assistant (conversation ids only), for the agent evals.

## Billing (after the trial)

- Once, per environment: make each Rdvia operator an operator (click by click: `billing-payments.md`, section 5). They sign up on the dashboard first.

  ```bash
  GOOGLE_APPLICATION_CREDENTIALS=… pnpm --filter @rdvia/infra platform-admin -- grant <operator email> --project <project> --yes
  ```

  They sign out and in again. With no business they land on the Operator page; with one, **Operator** is in the menu.

- The sweep issues an invoice 7 days before the trial or paid period ends, and the owner sees it under Plan & billing.
- When the money arrives (bank transfer, cash or cheque), open the business on `/operator` and record the payment with its method and reference. Never record card numbers.
- If nothing is paid, the assistant stops answering 7 days after the period ends. Messages are flagged in the inbox and calls are declined. Recording the payment turns the assistant back on at once.
- Wrong amount or plan agreed by phone: cancel the invoice on `/operator`. A new one is issued within 5 minutes at the current plan.

## 10. Offboarding

- **The business leaves.** The owner deletes the business from the dashboard (Account → Delete the business). This deletes its Firestore data, recordings and number routing, and signs every member out. Then remove the number from the WABA in WhatsApp Manager, or give the business back control of it as Meta's docs describe.
- **A member leaves.** They delete their own account under Account, or in the mobile app's settings. An owner first transfers the business to another member, or deletes it.
- **A client asks for their data.** The owner opens **Clients** in the dashboard (owner only, staff do not see it), finds the client by name or phone, then uses **Export data** (downloads a JSON file with the client, appointments, conversations, payments and calls: send it to the client through a safe channel) or **Delete** (confirm dialog; `client.export` / `client.delete`). Say that backups keep deleted data until they expire.
- Backups and point-in-time recovery keep deleted data until they expire (`infra/terraform`, [restore runbook](restore.md)). Say so when you answer a deletion request.
