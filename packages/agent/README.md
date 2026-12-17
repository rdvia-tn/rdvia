# @rdvia/agent

The AI receptionist, provider-neutral and without database access.

- `LlmProvider` (`src/llm.ts`): the interface the loop speaks. Adapters: `ClaudeProvider` (`@rdvia/agent/anthropic`,
  default model `claude-opus-5-5`, adaptive thinking, explicit `medium` effort, server-side refusal fallback,
  prompt cache breakpoint after the business context), `ScriptedProvider` (tests), `OfflineProvider` (local dev
  without a key: hands everything to the team).
- Tools (`src/tools.ts`): `get_business_info`, `check_availability`, `create_booking`, `reschedule_booking`,
  `cancel_booking`, `request_deposit`, `handoff_to_human`. Contracts only (zod input schemas, descriptions); the
  server implements `AgentToolHandlers` with domain functions. No tool takes a business or client id: both come
  from the conversation on the server.
- `runAgentTurn` (`src/loop.ts`): manual tool loop. Every tool input is validated with zod before a handler runs;
  invalid input, unknown tools and handler failures go back to the model as tool errors. Refusal, truncation,
  empty answers and the step limit (6) hand the conversation to a person.
- Prompt (`src/prompt.ts`): stable instructions (languages incl. Derja in Arabic or Latin script, WhatsApp style,
  confirm before booking, no health questions, handoff rules, prompt-injection guard), deterministic business
  context, per-turn context.

## Evals

`evals/cases.ts` holds 17 scripted conversations (Derja in both scripts, MSA, French, English; booking, reschedule,
cancel, deposit, prices, hours, handoff, complaint, health details, prompt injection, missing phone number), graded
by deterministic checks on tool calls, handoff, reply script and content. The tools run against a fake schedule.

```bash
ant auth login   # or set ANTHROPIC_API_KEY
pnpm --filter @rdvia/agent eval                 # all cases
pnpm --filter @rdvia/agent eval fr-cancel msa   # some cases
LLM_EFFORT=low pnpm --filter @rdvia/agent eval  # compare effort levels
LLM_PROVIDER=gemini pnpm --filter @rdvia/agent eval fr-cancel   # free test run on Gemini (GEMINI_API_KEY, EVAL_RPM=5 by default)
```

The eval calls the real model (a few requests per case) and costs money, so it is not part of `pnpm test` or CI.
Results go to `evals/results/` (git-ignored).
