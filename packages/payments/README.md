# @rdvia/payments

Payment gateways behind one interface (`PaymentProvider`), with the Flouci adapter. Used for appointment deposits
(ADR-0010).

- `FlouciClient.createPayment`: `POST /api/v2/generate_payment` (amount in millimes, card + wallet, signed v2 webhook).
- `FlouciClient.verifyPayment`: `GET /api/v2/verify_payment/{id}`, the status to trust. A webhook only announces it.
- `verifyFlouciSignature(rawBody, header, privateKey, now)`: `X-Flouci-Signature: t=…,v1=…`, HMAC-SHA256 keyed with
  the private token over `<t>.<raw body>`, constant-time, 300 s tolerance.
- `parseFlouciEvent(json)`: `payment.succeeded` / `payment.failed` with `event_id` (idempotency key) and `payment_id`.

How much a deposit is and how long a slot is held are decided in `@rdvia/shared`, never in the adapter. Adapters
never log card data, names or phone numbers.

Not documented by Flouci (checked 2026-12-07), so not relied on: idempotency keys for Generate Payment, rate limits
(the docs only warn against polling Verify Payment), partial refunds. Refunds are done by the team, not by Rdvia.

Sources: [docs index](https://docs.flouci.com/llms.txt), [generate payment](https://docs.flouci.com/api-reference/generate-transaction),
[verify payment](https://docs.flouci.com/api-reference/verify-transaction), payment webhooks, requests and testing
pages on [docs.flouci.com](https://docs.flouci.com).

```bash
pnpm --filter @rdvia/payments test
```
