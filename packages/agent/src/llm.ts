/**
 * Provider-neutral LLM interface (ADR-0004). The agent loop only speaks this; adapters (Gemini, ADR-0021)
 * translate to a vendor API. No vendor SDK types leak out of `src/adapters/`.
 */

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the tool input (object). */
  inputSchema: Record<string, unknown>;
}

export type LlmBlock =
  | { type: "text"; text: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; toolCallId: string; content: string; isError: boolean };

export interface LlmMessage {
  role: "user" | "assistant";
  content: LlmBlock[];
  /**
   * Opaque provider content for an assistant turn produced inside the current tool loop (e.g. Gemini parts with their thought
   * blocks with their signatures). Adapters must send it back unchanged instead of `content` when present.
   */
  providerContent?: unknown;
}

export interface LlmRequest {
  /** Stable instructions (cacheable): same for every conversation. */
  instructions: string;
  /** Per-business context (cacheable per business): services, hours, staff. */
  businessContext: string;
  /** Per-turn context (not cached): current time, client facts, upcoming appointments. */
  turnContext: string;
  messages: LlmMessage[];
  tools: ToolSpec[];
}

export type LlmStop = "end" | "tool_calls" | "max_tokens" | "refusal" | "other";

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
}

export interface LlmResponse {
  stop: LlmStop;
  content: LlmBlock[];
  providerContent?: unknown;
  usage: LlmUsage;
  /** Model that produced the answer (may differ from the requested one after a server-side fallback). */
  model: string;
}

export interface LlmProvider {
  readonly name: string;
  complete(request: LlmRequest): Promise<LlmResponse>;
}

export const textOf = (blocks: LlmBlock[]): string =>
  blocks
    .filter((b): b is Extract<LlmBlock, { type: "text" }> => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
