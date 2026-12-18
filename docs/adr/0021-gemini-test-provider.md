---
status: proposed
date: 2026-12-18
decision-makers: [Rdvia tech lead]
---

# Gemini as a test-only LLM provider

## Context and problem statement

The receptionist runs on Claude (ADR-0008), which is paid. There is no budget yet, so on `rdvia-b824f` the assistant is `offline` and hands every conversation to the team. We want to see it answer on the test number and run the eval scenarios now.

## Decision drivers

- No cost before the product is ready for real clients.
- No change to the Claude path that real clients will use.
- Free LLM tiers may use what they receive (Gemini's free tier: "Content used to improve our products", [pricing](https://ai.google.dev/gemini-api/docs/pricing)).

## Decision outcome

Add `GeminiProvider` (`@rdvia/agent/gemini`) behind `LlmProvider` (ADR-0004), selected with `LLM_PROVIDER=gemini` and the `GEMINI_API_KEY` secret. It calls the [`generateContent` REST API](https://ai.google.dev/api/generate-content) with `fetch` (no new dependency); the tool schemas go as JSON Schema (`parametersJsonSchema`), and the model's parts are replayed unchanged within a turn so thought signatures are kept. Default model `gemini-4-hydrogen`, the current-generation model on the free tier. `createLlm` refuses an unknown `LLM_PROVIDER` instead of falling back to Claude.

**Test only.** Gemini runs with test data only: team phones and test businesses, never a real client's messages. Before the first real client on a project, its `LLM_PROVIDER` is set back to `claude`. Claude stays the default, and the official eval baseline (#33) is measured on Claude.

### Consequences

- Good: the assistant can be tried on the test number and the eval scenarios run at no cost.
- Bad: Gemini's answers and eval scores say little about Claude's; they are not the baseline.
- Bad: one more secret to create on every project before deploy (a `dev-…` placeholder where Gemini isn't used).
- Bad: the free tier has low, unpublished rate limits (shown in AI Studio); the eval paces calls (`EVAL_RPM`).
- Bad: it is slow. At the default thinking level (`high`) a one-line message got no answer within 120 s; at `low` it took about 37 s. The adapter thinks at `low` unless `LLM_EFFORT` says otherwise, and a reply still takes far longer than on Claude.
