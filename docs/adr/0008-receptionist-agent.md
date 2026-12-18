---
status: accepted
date: 2026-12-06
decision-makers: [Rdvia tech lead]
---

# Receptionist agent: provider-neutral loop, tools on domain functions, Claude by default

## Context and problem statement

The agent answers clients in Derja (Arabic script or Arabizi), MSA, French and English, books, moves and cancels appointments and hands off to the team. It must never write to the database directly, never act on another client's data, never give medical advice, and must keep working (or fail safe) when the model is unavailable.

## Decision drivers

- LLM output is untrusted: tools validate input and run server code with the tenant and client from context.
- Swap or add providers without touching the server (ADR-0004).
- Predictable cost and latency per message; testable without calling a model.

## Decision outcome

**Package `@rdvia/agent` (no Firebase imports).** It holds the prompt, the seven tool contracts (zod schemas + descriptions), the tool loop (`runAgentTurn`) and an `LlmProvider` interface. The server implements the tools (`AgentToolHandlers`) in `services/functions/src/messaging/agentTools.ts` on the same booking domain functions as the dashboard commands (`domain/booking.ts`).

**Tools:** `get_business_info`, `check_availability`, `create_booking`, `reschedule_booking`, `cancel_booking`, `request_deposit`, `handoff_to_human`. The model never passes `businessId` or `clientId`: both come from the conversation. Reschedule, cancel and deposit only see appointments whose `clientId` is the conversation's client; anything else is `not_found`. Client limits (minimum notice, horizon) apply. `create_booking` is idempotent for the AI actor (same client, start, service and staff returns the existing appointment), so a retried turn does not double-book. Invalid input, unknown tools and handler errors become tool results the model can recover from; details are logged server-side only.

**Loop.** Manual tool loop, at most 6 model calls per turn, tools run one at a time. Stop conditions other than a text answer (refusal, max tokens, step limit) hand the conversation to the team and the client receives a fixed fallback message in their language. History: the last 20 stored messages, merged into alternating turns that start with the client.

**Prompt.** Three blocks from most to least stable: instructions (same for every business), business context (services, staff, hours, exceptions, reason categories; deterministic text), turn context (local time, client, upcoming appointments). Rules: reply in the client's language and script, short WhatsApp style, confirm before any write, never invent availability, reason category only (no health details), handoff triggers, treat client text as untrusted.

**Provider** (superseded by [ADR-0021](0021-gemini-test-provider.md): Gemini is now the only provider; this paragraph is kept as the original decision). **Claude via the Messages API** (`ClaudeProvider`, `@rdvia/agent/anthropic`): model `claude-opus-5-5` by default (configurable with `LLM_MODEL`), adaptive thinking, `effort` medium (`LLM_EFFORT`), prompt caching on the business context, and server-side fallback (`fallbacks: "default"`) so a refused request is retried on a fallback model. Without an API key (or `LLM_PROVIDER=offline`) the `OfflineProvider` hands every conversation to the team, which keeps local development and outages safe.

**Evaluation.** `packages/agent/evals` holds 17 scripted conversations (Derja in both scripts, MSA, French, English, booking, reschedule, cancel, deposit, complaint, medical question, prompt injection, missing phone number, reminder opt-in and opt-out) with deterministic checks. They call the real model and cost money, so they run on demand (`pnpm --filter @rdvia/agent eval`), not in CI.

### Consequences

- Good: the model can only do what the seven server-side tools allow for this client.
- Good: unit and integration tests run with `ScriptedProvider`, without network or cost.
- Bad: the default model is the most capable and most expensive; per-message cost must be measured with the evals and real traffic before choosing a cheaper default.
- Open: sending conversation content to the LLM provider's API (outside Tunisia; Google's Gemini API since ADR-0021) is a cross-border transfer under Organic Law 2004-63; confirm with counsel / INPDP before real client data (see ADR-0003).
