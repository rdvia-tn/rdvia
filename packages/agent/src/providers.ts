import type { LlmProvider, LlmRequest, LlmResponse } from "./llm.js";

const ZERO = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };

/**
 * Plays back canned responses in order (tests, local smoke runs). Records every request so tests can check what
 * the model would have seen. Throws when it runs out, like a provider outage.
 */
export class ScriptedProvider implements LlmProvider {
  readonly name = "scripted";
  readonly requests: LlmRequest[] = [];
  private readonly queue: (Omit<LlmResponse, "usage" | "model"> & Partial<Pick<LlmResponse, "usage" | "model">>)[];

  constructor(responses: ScriptedProvider["queue"]) {
    this.queue = [...responses];
  }

  complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(structuredClone(request));
    const next = this.queue.shift();
    if (!next) return Promise.reject(new Error("ScriptedProvider: no response left"));
    return Promise.resolve({ usage: ZERO, model: "scripted", ...next });
  }
}

/**
 * Used when no LLM key is configured (local emulators without ANTHROPIC_API_KEY): hands every conversation to
 * the team, so the inbox and handoff flow can be tried without calling a model.
 */
export class OfflineProvider implements LlmProvider {
  readonly name = "offline";

  /** Stateless: asks for a handoff, then ends the turn once the tool result is back. */
  complete(request: LlmRequest): Promise<LlmResponse> {
    const last = request.messages.at(-1);
    if (last?.content.some((b) => b.type === "tool_result")) {
      return Promise.resolve({ stop: "end", content: [], usage: ZERO, model: "offline" });
    }
    return Promise.resolve({
      stop: "tool_calls",
      content: [
        { type: "tool_call", id: "offline_handoff", name: "handoff_to_human", input: { reason: "agent_unsure" } },
      ],
      usage: ZERO,
      model: "offline",
    });
  }
}
