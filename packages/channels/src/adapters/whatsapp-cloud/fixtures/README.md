# Webhook fixtures

Built from the field paths in Meta's webhook reference (values are fake: test phone numbers and ids), not copied
from Meta's pages:

- messages: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages
- statuses: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status

When Meta changes the payload, update these from the reference and keep the parser tolerant of unknown fields.
