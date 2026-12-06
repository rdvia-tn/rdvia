import Anthropic from "@anthropic-ai/sdk";
import type { LlmBlock, LlmMessage, LlmProvider, LlmRequest, LlmResponse, LlmStop } from "../llm.js";

/** Default model: Claude Opus 5.5 (current default Claude model). Override with LLM_MODEL. */
export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";

type Effort = "low" | "medium" | "high" | "xhigh" | "max";
type BetaParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type BetaParam = Anthropic.Beta.Messages.BetaMessageParam;
type BetaBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;

export interface ClaudeConfig {
  /** From Secret Manager (ANTHROPIC_API_KEY). Omit to let the SDK read the environment. */
  apiKey?: string;
  model?: string;
  /** Thinking depth / token spend. Default `medium` (the model's default), set explicitly. */
  effort?: Effort;
  maxTokens?: number;
  /** Per request, in ms. The SDK retries timeouts, 429 and 5xx `maxRetries` times. */
  timeoutMs?: number;
  maxRetries?: number;
  /**
   * Server-side fallback: if the model declines a request, the API re-runs it on a fallback model chosen by
   * refusal category (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`). On by default.
   */
  fallbacks?: boolean;
  /** Injected client (tests). */
  client?: Pick<Anthropic, "beta">;
}

function toParam(m: LlmMessage): BetaParam {
  if (m.role === "assistant" && m.providerContent !== undefined) {
    // Same-turn replay: thinking blocks and signatures go back unchanged.
    return { role: "assistant", content: m.providerContent as BetaBlockParam[] };
  }
  const content: BetaBlockParam[] = m.content.map((b): BetaBlockParam => {
    switch (b.type) {
      case "text":
        return { type: "text", text: b.text };
      case "tool_call":
        return { type: "tool_use", id: b.id, name: b.name, input: b.input as Record<string, unknown> };
      case "tool_result":
        return { type: "tool_result", tool_use_id: b.toolCallId, content: b.content, is_error: b.isError };
    }
  });
  return { role: m.role, content };
}

const STOPS: Partial<Record<string, LlmStop>> = {
  end_turn: "end",
  tool_use: "tool_calls",
  max_tokens: "max_tokens",
  refusal: "refusal",
};

/** Claude via the Messages API with a manual tool loop (the loop lives in `runAgentTurn`). */
export class ClaudeProvider implements LlmProvider {
  readonly name = "claude";
  private readonly client: Pick<Anthropic, "beta">;

  constructor(private readonly config: ClaudeConfig = {}) {
    this.client =
      config.client ??
      new Anthropic({
        ...(config.apiKey ? { apiKey: config.apiKey } : {}),
        timeout: config.timeoutMs ?? 60_000,
        maxRetries: config.maxRetries ?? 2,
      });
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const fallbacks = this.config.fallbacks ?? true;
    const params: BetaParams = {
      model: this.config.model ?? DEFAULT_CLAUDE_MODEL,
      max_tokens: this.config.maxTokens ?? 16_000,
      thinking: { type: "adaptive" },
      output_config: { effort: this.config.effort ?? "medium" },
      ...(fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      // Cache breakpoint after the business context: tools + instructions + business are reused across turns.
      system: [
        { type: "text", text: request.instructions },
        { type: "text", text: request.businessContext, cache_control: { type: "ephemeral" } },
        { type: "text", text: request.turnContext },
      ],
      tools: request.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema,
      })),
      messages: request.messages.map(toParam),
    };

    const res = await this.client.beta.messages.create(params);
    const content: LlmBlock[] = [];
    for (const block of res.content) {
      if (block.type === "text") content.push({ type: "text", text: block.text });
      else if (block.type === "tool_use")
        content.push({ type: "tool_call", id: block.id, name: block.name, input: block.input });
    }
    return {
      stop: (res.stop_reason && STOPS[res.stop_reason]) ?? "other",
      content,
      providerContent: res.content,
      usage: {
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
        cacheReadTokens: res.usage.cache_read_input_tokens ?? 0,
      },
      model: res.model,
    };
  }
}
