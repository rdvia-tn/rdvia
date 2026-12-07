# @rdvia/channels

Messaging channels behind one interface (`ChannelProvider`), with the WhatsApp Cloud API adapter.

- `verifySignature(rawBody, header, appSecret)`: `X-Hub-Signature-256` (HMAC-SHA256 of the exact bytes, app secret).
- `verifySubscription(query, verifyToken)`: the `hub.mode` / `hub.verify_token` / `hub.challenge` handshake.
- `parseWebhook(json)`: inbound messages and delivery statuses per business phone number; unknown fields ignored.
- `WhatsAppCloudClient`: `POST /{version}/{phone-number-id}/messages` (text, template, mark as read).

Push notifications: `PushProvider` (`send` up to `maxBatch` messages, `receipts`) and `ExpoPushClient`, the Expo Push
Service adapter (`POST /send`, `POST /getReceipts`, optional access token). A ticket or receipt with
`DeviceNotRegistered` is reported as `deviceGone`; network errors, 429 and 5xx as retryable. Source:
[sending notifications](https://docs.expo.dev/push-notifications/sending-notifications/).

What may be sent (24-hour customer service window, templates only outside it) is decided by `canSend` in
`@rdvia/shared`, never in the adapter. Adapters never log phone numbers or message bodies.

Sources (checked 2026-12-06): [webhook endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint),
[messages webhook reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages),
[send messages](https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages),
[mark as read](https://developers.facebook.com/docs/whatsapp/cloud-api/guides/mark-message-as-read),
[error codes](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes),
[Graph API versions](https://developers.facebook.com/docs/graph-api/changelog/versions).

```bash
pnpm --filter @rdvia/channels test
```
