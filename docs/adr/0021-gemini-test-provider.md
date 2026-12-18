---
status: proposed
date: 2026-12-18
decision-makers: [Rdvia tech lead]
---

# Gemini as the LLM provider

## Context and problem statement

The receptionist ran on Claude (ADR-0008), which is paid. Rdvia is an intern project with no budget for it, so on `rdvia-b824f` the assistant was `offline` and handed every conversation to the team. Which provider should Rdvia use?

## Decision drivers

- No cost while the product is built and tested.
- One provider to maintain and evaluate, so the eval baseline measures the model that clients will meet.
- Free LLM tiers may use what they receive. Gemini's free tier: "Content used to improve our products" ([pricing](https://ai.google.dev/gemini-api/docs/pricing)); its terms say not to submit personal information to the unpaid services ([terms](https://aistudio.google.com/docs/terms)).

## Decision outcome

**Gemini is the only LLM provider.** `GeminiProvider` (`@rdvia/agent/gemini`) implements `LlmProvider` (ADR-0004) on the [`generateContent` REST API](https://ai.google.dev/api/generate-content) with `fetch` (no new dependency). Tool schemas go as JSON Schema (`parametersJsonSchema`), and the model's parts are replayed unchanged within a turn so thought signatures are kept. Default model `gemini-4-hydrogen` (the current-generation model on the free tier), thinking `low`. `LLM_PROVIDER` is `gemini` (default) or `offline`; anything else fails. The Claude adapter, the Anthropic SDK and `ANTHROPIC_API_KEY` are removed. The eval set runs on Gemini, and its baseline (#33) is measured there.

**Free tier: test data only.** While the key's Google project is on the free tier, Gemini sees test businesses and team phones only, never a real client's messages. Before the first real client, the key moves to a paid tier, where content is not used to improve Google's products, and the privacy register is checked again.

### Consequences

- Good: the assistant answers on the test number and the evals run at no cost.
- Good: one adapter, one secret (`GEMINI_API_KEY`).
- Bad: going live with real clients still needs a paid Gemini tier and a review of the cross-border transfer (processing register, open question 1).
- Bad: the free tier has low limits, published only in AI Studio; the eval paces calls (`EVAL_RPM`).
- Bad: it is slow. At the default thinking level (`high`) a one-line message got no answer within 120 s; at `low` it took about 37 s.
- Neutral: going back to another provider means a new adapter behind `LlmProvider`; the Claude adapter is in git history (ADR-0008).
