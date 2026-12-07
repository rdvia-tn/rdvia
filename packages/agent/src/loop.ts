import type { HandoffReason } from "@rdvia/shared";
import { textOf, type LlmBlock, type LlmMessage, type LlmProvider, type LlmUsage } from "./llm.js";
import { INSTRUCTIONS } from "./prompt.js";
import { toolInputSchemas, toolSpecs, type AgentToolHandlers, type ToolName, type ToolResult } from "./tools.js";

export interface AgentTurnInput {
  provider: LlmProvider;
  handlers: AgentToolHandlers;
  businessContext: string;
  turnContext: string;
  /** Conversation so far as plain text turns; must end with the client's message. */
  history: LlmMessage[];
  /** Model calls per turn (each tool round is one call). */
  maxSteps?: number;
}

export type AgentOutcome = "replied" | "handoff" | "refused" | "truncated" | "max_steps";

export interface AgentTurnResult {
  outcome: AgentOutcome;
  /** Text to send to the client, or null when the caller should send the fallback reply. */
  reply: string | null;
  /** Set when the conversation must go to a person. */
  handoff: HandoffReason | null;
  toolCalls: { name: string; ok: boolean; error?: string }[];
  steps: number;
  usage: LlmUsage;
  model: string | null;
}

const isToolName = (name: string): name is ToolName => name in toolInputSchemas;

async function runTool(handlers: AgentToolHandlers, name: string, input: unknown): Promise<ToolResult> {
  if (!isToolName(name)) return { ok: false, error: "unknown_tool" };
  const parsed = toolInputSchemas[name].safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
    return { ok: false, error: "invalid_input", message: issues.slice(0, 500) };
  }
  try {
    const handler = handlers[name] as (input: unknown) => Promise<ToolResult>;
    return await handler(parsed.data);
  } catch {
    // Details are logged by the server; the model only learns that the tool failed.
    return { ok: false, error: "internal_error" };
  }
}

/**
 * One agent turn: call the model, run the tools it asks for (validated with zod, executed by server handlers),
 * feed the results back, until it answers in text or a stop condition hands the conversation to a person.
 * The model never writes to the database; handlers do, with the tenant and client from the server context.
 */
export async function runAgentTurn(input: AgentTurnInput): Promise<AgentTurnResult> {
  const maxSteps = input.maxSteps ?? 6;
  const messages: LlmMessage[] = [...input.history];
  const usage: LlmUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
  const toolCalls: AgentTurnResult["toolCalls"] = [];
  let handoff: HandoffReason | null = null;
  let model: string | null = null;

  const done = (outcome: AgentOutcome, reply: string | null, steps: number): AgentTurnResult => ({
    outcome,
    reply,
    handoff: outcome === "replied" || outcome === "handoff" ? handoff : (handoff ?? "agent_unsure"),
    toolCalls,
    steps,
    usage,
    model,
  });

  for (let step = 1; step <= maxSteps; step++) {
    const res = await input.provider.complete({
      instructions: INSTRUCTIONS,
      businessContext: input.businessContext,
      turnContext: input.turnContext,
      messages,
      tools: toolSpecs,
    });
    usage.inputTokens += res.usage.inputTokens;
    usage.outputTokens += res.usage.outputTokens;
    usage.cacheReadTokens += res.usage.cacheReadTokens;
    model = res.model;

    // A refusal or a truncated answer can cut a tool call mid-input: never run that turn's tools.
    if (res.stop === "refusal") return done("refused", null, step);
    if (res.stop === "max_tokens") return done("truncated", null, step);

    const calls = res.content.filter((b): b is Extract<LlmBlock, { type: "tool_call" }> => b.type === "tool_call");
    if (calls.length === 0) {
      const reply = textOf(res.content);
      if (handoff) return done("handoff", reply || null, step);
      return reply ? done("replied", reply, step) : done("max_steps", null, step);
    }

    messages.push({ role: "assistant", content: res.content, providerContent: res.providerContent });
    // Parallel tool calls: run them in order (bookings must not race each other) and return all results in one turn.
    const results: LlmBlock[] = [];
    for (const call of calls) {
      const result = await runTool(input.handlers, call.name, call.input);
      toolCalls.push(result.ok ? { name: call.name, ok: true } : { name: call.name, ok: false, error: result.error });
      if (result.ok && call.name === "handoff_to_human") {
        handoff = (call.input as { reason: HandoffReason }).reason;
      }
      results.push({
        type: "tool_result",
        toolCallId: call.id,
        content: JSON.stringify(result.ok ? result.data : { error: result.error, message: result.message }),
        isError: !result.ok,
      });
    }
    messages.push({ role: "user", content: results });
  }
  return done("max_steps", null, maxSteps);
}
