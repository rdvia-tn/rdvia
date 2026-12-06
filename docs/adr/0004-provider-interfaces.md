---
status: accepted
date: 2026-12-06
decision-makers: [Rdvia tech lead]
---

# Provider interfaces for channels, payments and the LLM

## Context and problem statement

Rdvia talks to three kinds of external providers whose choice will change over time: messaging channels (WhatsApp Cloud API first, phone calls later), payment gateways (a Tunisian gateway first, for example Konnect or Flouci) and LLMs (Claude through the Anthropic SDK by default). How do we keep the domain independent of any one vendor while still handling vendor rules such as WhatsApp's 24-hour customer-service window?

## Decision drivers

- Swap or add a provider without touching booking logic.
- Test the agent and the scheduling flow without network calls.
- Security: signature verification and idempotency must not be optional per adapter.
- The LLM must never write to the database directly.

## Considered options

- Provider interfaces in dedicated packages, adapters behind them
- Call vendor SDKs directly from Cloud Functions
- A third-party aggregation layer (one SDK for many channels or gateways)

## Decision outcome

Chosen option: **interfaces in `packages/channels`, `packages/payments` and `packages/agent`, with one adapter per vendor.** Signatures below are illustrative; exact types are written in the phase that implements each adapter, against the vendor's official docs.

```ts
// packages/channels
interface ChannelProvider {
  readonly channel: "whatsapp" | "voice";
  verifyWebhook(req: RawRequest): Promise<boolean>; // signature check on the raw body
  parseInbound(req: RawRequest): InboundEvent[]; // normalised messages and status updates, each with a provider event id
  send(msg: OutboundMessage): Promise<SendResult>;
}
type OutboundMessage =
  | { kind: "session"; to: E164; text: string } // only inside the customer-service window
  | { kind: "template"; to: E164; template: TemplateRef; params: string[] };

// packages/payments
interface PaymentProvider {
  createPaymentLink(req: DepositRequest): Promise<PaymentLink>;
  verifyWebhook(req: RawRequest): Promise<boolean>;
  parseEvent(req: RawRequest): PaymentEvent; // normalised status + provider event id
}

// packages/agent
interface LlmProvider {
  complete(req: { system: string; messages: ChatTurn[]; tools: ToolDefinition[] }): Promise<LlmResult>;
}
```

Rules that every adapter and caller follows:

1. **Signature first.** Webhook handlers reject a request before parsing if `verifyWebhook` fails.
2. **Idempotency.** Each inbound event carries the provider's event id; handlers record processed ids in Firestore inside the same transaction as the side effect, so retries and duplicate deliveries are no-ops.
3. **Messaging window is a domain rule, not an adapter detail.** The conversation stores the time of the client's last inbound message. The domain decides `session` vs `template`; the WhatsApp adapter refuses a `session` message outside the window. Reminders and deposit links are always templates. Window length and template rules are checked against Meta's official documentation in Phase 2.
4. **LLM tools call domain functions.** The agent exposes `check_availability`, `create_booking`, `reschedule_booking`, `cancel_booking`, `request_deposit`, `get_business_info` and `handoff_to_human`. Each tool's input is a zod schema (also used to produce the JSON schema sent to the LLM). The handler validates the input, injects `businessId` and `conversationId` from the server context (never from the model), and calls the same domain functions the dashboard uses. The model never sees credentials or writes to Firestore.
5. **Fakes ship with the interfaces.** Each package exports an in-memory fake, used by unit tests and by the agent eval set.

### Consequences

- Good, because the scheduling and agent packages are testable offline and deterministic.
- Good, because adding voice (Phase 4) means a new `ChannelProvider`, not a new booking flow.
- Bad, because a normalised model can hide vendor features; adapters may expose typed extras where needed.
- Bad, because one more layer to maintain. Accepted: there will be at least two adapters per interface (real + fake) from day one.

### Confirmation

- Lint rule or review check: no vendor SDK imports outside the adapter folders (enforced with ESLint `no-restricted-imports` when the packages exist).
- Unit tests for each adapter's signature verification with known-good and tampered payloads.

## Pros and cons of the options

### Vendor SDKs directly in functions

- Good, because less code at first.
- Bad, because vendor rules leak into business logic, tests need network mocks, and switching gateway is a rewrite.

### Aggregation layer

- Good, because many channels or gateways behind one API.
- Bad, because it adds a paid intermediary in the data path (another personal-data processor and possibly another cross-border transfer), and local Tunisian gateways may not be covered.

## More information

Official docs to check when implementing: [WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/about-the-platform), the chosen gateway's API docs, [Anthropic tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview).
