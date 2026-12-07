import { describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { ClaudeProvider, DEFAULT_CLAUDE_MODEL } from "./anthropic.js";
import type { LlmRequest } from "../llm.js";

const request: LlmRequest = {
  instructions: "INSTR",
  businessContext: "BIZ",
  turnContext: "TURN",
  tools: [{ name: "get_business_info", description: "d", inputSchema: { type: "object", properties: {} } }],
  messages: [
    { role: "user", content: [{ type: "text", text: "hi" }] },
    {
      role: "assistant",
      content: [{ type: "tool_call", id: "t1", name: "get_business_info", input: {} }],
      providerContent: [
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "tool_use", id: "t1", name: "get_business_info", input: {} },
      ],
    },
    { role: "user", content: [{ type: "tool_result", toolCallId: "t1", content: "{}", isError: false }] },
    {
      role: "assistant",
      content: [
        { type: "text", text: "earlier answer" },
        { type: "tool_call", id: "t0", name: "x", input: { a: 1 } },
      ],
    },
  ],
};

function fakeClient(response: Record<string, unknown>) {
  const create = vi.fn(() => Promise.resolve(response));
  return { client: { beta: { messages: { create } } } as unknown as Pick<Anthropic, "beta">, create };
}

const okResponse = {
  model: "claude-opus-5-5",
  stop_reason: "tool_use",
  content: [
    { type: "thinking", thinking: "", signature: "s" },
    { type: "text", text: "Je vérifie." },
    { type: "tool_use", id: "t2", name: "check_availability", input: { service_id: "s" } },
  ],
  usage: { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 1000 },
};

describe("ClaudeProvider", () => {
  it("sends adaptive thinking, explicit effort, server-side fallback and a cache breakpoint after the business context", async () => {
    const { client, create } = fakeClient(okResponse);
    await new ClaudeProvider({ client }).complete(request);
    const params = (create.mock.calls[0] as unknown[] | undefined)?.[0] as Record<string, unknown>;
    expect(params).toMatchObject({
      model: DEFAULT_CLAUDE_MODEL,
      max_tokens: 16_000,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [
        { type: "text", text: "INSTR" },
        { type: "text", text: "BIZ", cache_control: { type: "ephemeral" } },
        { type: "text", text: "TURN" },
      ],
      tools: [{ name: "get_business_info", description: "d", input_schema: { type: "object", properties: {} } }],
    });
    expect(params).not.toHaveProperty("tool_choice");
    expect(params).not.toHaveProperty("temperature");
    const messages = params.messages as { role: string; content: unknown }[];
    expect(messages[1]?.content).toEqual(request.messages[1]?.providerContent); // replayed unchanged
    expect(messages[2]?.content).toEqual([{ type: "tool_result", tool_use_id: "t1", content: "{}", is_error: false }]);
    expect(messages[3]?.content).toEqual([
      { type: "text", text: "earlier answer" },
      { type: "tool_use", id: "t0", name: "x", input: { a: 1 } },
    ]);
  });

  it("maps the response to provider-neutral blocks and keeps raw content for replay", async () => {
    const { client } = fakeClient(okResponse);
    const r = await new ClaudeProvider({
      client,
      model: "claude-sonnet-5-5",
      effort: "low",
      fallbacks: false,
    }).complete(request);
    expect(r).toEqual({
      stop: "tool_calls",
      content: [
        { type: "text", text: "Je vérifie." },
        { type: "tool_call", id: "t2", name: "check_availability", input: { service_id: "s" } },
      ],
      providerContent: okResponse.content,
      usage: { inputTokens: 1200, outputTokens: 80, cacheReadTokens: 1000 },
      model: "claude-opus-5-5",
    });
  });

  it("omits the fallback beta when disabled and maps stop reasons", async () => {
    for (const [stop_reason, expected] of [
      ["end_turn", "end"],
      ["refusal", "refusal"],
      ["max_tokens", "max_tokens"],
      ["pause_turn", "other"],
      [null, "other"],
    ] as const) {
      const { client, create } = fakeClient({
        ...okResponse,
        stop_reason,
        usage: { input_tokens: 1, output_tokens: 1 },
      });
      const r = await new ClaudeProvider({ client, fallbacks: false }).complete(request);
      expect(r.stop).toBe(expected);
      expect(r.usage.cacheReadTokens).toBe(0);
      const params = (create.mock.calls[0] as unknown[] | undefined)?.[0] as Record<string, unknown>;
      expect(params).not.toHaveProperty("fallbacks");
      expect(params).not.toHaveProperty("betas");
    }
  });

  it("builds a real SDK client when none is injected", () => {
    expect(new ClaudeProvider({ apiKey: "sk-test" }).name).toBe("claude");
  });
});
