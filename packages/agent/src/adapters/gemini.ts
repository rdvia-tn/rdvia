import type { LlmBlock, LlmMessage, LlmProvider, LlmRequest, LlmResponse, LlmStop } from "../llm.js";

/**
 * Gemini through the `generateContent` REST API (https://ai.google.dev/api/generate-content), with plain `fetch`.
 * Test provider only (ADR-0021): free tier, test data only. Claude stays the provider for real clients.
 */
export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";
const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export interface GeminiConfig {
  apiKey: string;
  model?: string;
  /**
   * Thinking level (`generationConfig.thinkingConfig.thinkingLevel`). Default `low`: at the model's own default
   * (`high` on Gemini 4) a one-line message took over 120 s on the free tier; `low` answered in about 37 s.
   */
  effort?: "low" | "medium" | "high" | "xhigh";
  /** Retries on 429 and 5xx (free-tier rate limits), with exponential backoff from `retryDelayMs`. */
  maxRetries?: number;
  retryDelayMs?: number;
  /** Per request, in ms. */
  timeoutMs?: number;
  /** Injected fetch (tests). */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

interface Part {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
}
interface Content {
  role: "user" | "model";
  parts: Part[];
}
interface GenerateContentResponse {
  candidates?: { content?: Content; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    cachedContentTokenCount?: number;
    toolUsePromptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

/** Gemini may leave `functionCall.id` empty; such calls get a local id and are answered by name only. */
const NO_ID = "gemini-noid:";

const STOPS: Partial<Record<string, LlmStop>> = {
  STOP: "end",
  MAX_TOKENS: "max_tokens",
  SAFETY: "refusal",
  PROHIBITED_CONTENT: "refusal",
  BLOCKLIST: "refusal",
  SPII: "refusal",
  RECITATION: "refusal",
};

const parse = (s: string): unknown => {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const idOf = (id: string) => (id.startsWith(NO_ID) ? {} : { id });

function toContent(m: LlmMessage, callNames: Map<string, string>): Content {
  // Same-turn replay: the model's parts go back unchanged, with their thought signatures.
  if (m.role === "assistant" && m.providerContent !== undefined) return m.providerContent as Content;
  const parts = m.content.map((b): Part => {
    switch (b.type) {
      case "text":
        return { text: b.text };
      case "tool_call":
        return { functionCall: { ...idOf(b.id), name: b.name, args: b.input as Record<string, unknown> } };
      case "tool_result": {
        const value = parse(b.content);
        const name = callNames.get(b.toolCallId);
        if (!name) throw new Error(`Gemini: tool result for an unknown call ${b.toolCallId}`);
        const response = b.isError ? { error: value } : isObject(value) ? value : { result: value };
        return { functionResponse: { ...idOf(b.toolCallId), name, response } };
      }
    }
  });
  return { role: m.role === "assistant" ? "model" : "user", parts };
}

export class GeminiProvider implements LlmProvider {
  readonly name = "gemini";
  private readonly model: string;
  private readonly fetch: NonNullable<GeminiConfig["fetch"]>;

  constructor(private readonly config: GeminiConfig) {
    this.model = config.model ?? DEFAULT_GEMINI_MODEL;
    this.fetch = config.fetch ?? ((url, init) => fetch(url, init));
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const callNames = new Map<string, string>();
    for (const m of request.messages)
      for (const b of m.content) if (b.type === "tool_call") callNames.set(b.id, b.name);

    const body = {
      systemInstruction: {
        parts: [{ text: request.instructions }, { text: request.businessContext }, { text: request.turnContext }],
      },
      tools: [
        {
          functionDeclarations: request.tools.map((t) => ({
            name: t.name,
            description: t.description,
            parametersJsonSchema: t.inputSchema,
          })),
        },
      ],
      contents: request.messages.map((m) => toContent(m, callNames)),
      generationConfig: { thinkingConfig: { thinkingLevel: (this.config.effort ?? "low").toUpperCase() } },
    };
    const data = await this.post(JSON.stringify(body));

    const candidate = data.candidates?.[0];
    const content: LlmBlock[] = [];
    for (const p of candidate?.content?.parts ?? []) {
      if (p.thought) continue;
      if (p.text) content.push({ type: "text", text: p.text });
      if (p.functionCall) {
        const id = p.functionCall.id ?? `${NO_ID}${globalThis.crypto.randomUUID()}`;
        content.push({ type: "tool_call", id, name: p.functionCall.name, input: p.functionCall.args ?? {} });
      }
    }
    const u = data.usageMetadata ?? {};
    const cached = u.cachedContentTokenCount ?? 0;
    const stop: LlmStop = data.promptFeedback?.blockReason
      ? "refusal"
      : content.some((b) => b.type === "tool_call")
        ? "tool_calls"
        : (STOPS[candidate?.finishReason ?? ""] ?? "other");
    return {
      stop,
      content,
      ...(candidate?.content ? { providerContent: candidate.content } : {}),
      usage: {
        inputTokens: (u.promptTokenCount ?? 0) + (u.toolUsePromptTokenCount ?? 0) - cached,
        cacheReadTokens: cached,
        outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
      },
      model: this.model,
    };
  }

  private async post(body: string): Promise<GenerateContentResponse> {
    const { maxRetries = 2, retryDelayMs = 2_000, timeoutMs = 60_000 } = this.config;
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetch(`${BASE_URL}/models/${this.model}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": this.config.apiKey },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      }).catch((e: unknown) => {
        // Not retried: a model that took this long would most likely take as long again.
        if (e instanceof DOMException && e.name === "TimeoutError")
          throw new Error(`Gemini ${this.model}: no answer within ${String(timeoutMs / 1000)} s`);
        throw e;
      });
      if (res.ok) return (await res.json()) as GenerateContentResponse;
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, retryDelayMs * 2 ** attempt));
        continue;
      }
      // Google's error explains bad requests (e.g. a schema it refuses). It describes the request, not its text.
      const err = ((await res.json().catch(() => ({}))) as { error?: { status?: string; message?: string } }).error;
      throw new Error(`Gemini ${String(res.status)} ${err?.status ?? ""}: ${(err?.message ?? "").slice(0, 300)}`);
    }
  }
}
