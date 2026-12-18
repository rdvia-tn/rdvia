import { describe, expect, it, vi } from "vitest";
import { DEFAULT_GEMINI_MODEL, GeminiProvider } from "./gemini.js";
import type { LlmRequest } from "../llm.js";

const request: LlmRequest = {
  instructions: "INSTR",
  businessContext: "BIZ",
  turnContext: "TURN",
  tools: [
    {
      name: "check_availability",
      description: "d",
      inputSchema: { type: "object", properties: { date: { type: "string" } }, required: ["date"] },
    },
  ],
  messages: [
    { role: "user", content: [{ type: "text", text: "Bonjour" }] },
    { role: "assistant", content: [{ type: "text", text: "earlier answer" }] },
    { role: "user", content: [{ type: "text", text: "lundi ?" }] },
    {
      role: "assistant",
      content: [{ type: "tool_call", id: "fc1", name: "check_availability", input: { date: "2026-12-07" } }],
      providerContent: {
        role: "model",
        parts: [
          {
            functionCall: { id: "fc1", name: "check_availability", args: { date: "2026-12-07" } },
            thoughtSignature: "sig",
          },
        ],
      },
    },
    {
      role: "user",
      content: [{ type: "tool_result", toolCallId: "fc1", content: '{"slots":[]}', isError: false }],
    },
  ],
};

// Shape from the generateContent reference: https://ai.google.dev/api/generate-content
const okBody = {
  candidates: [
    {
      content: {
        role: "model",
        parts: [
          { text: "thinking", thought: true },
          { text: "Je vérifie." },
          { functionCall: { name: "check_availability", args: { date: "2026-12-08" } }, thoughtSignature: "s2" },
        ],
      },
      finishReason: "STOP",
    },
  ],
  usageMetadata: {
    promptTokenCount: 1200,
    cachedContentTokenCount: 200,
    candidatesTokenCount: 30,
    thoughtsTokenCount: 50,
  },
};

function fakeFetch(...responses: { status: number; body: unknown }[]) {
  const queue = [...responses];
  return vi.fn((_url: string, _init: RequestInit) => {
    const next = queue.shift() ?? { status: 500, body: {} };
    return Promise.resolve(new Response(JSON.stringify(next.body), { status: next.status }));
  });
}

const sent = (f: ReturnType<typeof fakeFetch>, call = 0) => {
  const [url, init] = f.mock.calls[call] ?? [];
  return {
    url,
    headers: init?.headers as Record<string, string>,
    body: JSON.parse(init?.body as string) as Record<string, unknown>,
  };
};

describe("GeminiProvider", () => {
  it("sends the prompt, the tools as JSON Schema and the history to generateContent", async () => {
    const fetch = fakeFetch({ status: 200, body: okBody });
    await new GeminiProvider({ apiKey: "k", fetch }).complete(request);
    const { url, headers, body } = sent(fetch);
    expect(url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}:generateContent`);
    expect(headers["x-goog-api-key"]).toBe("k");
    expect(body.systemInstruction).toEqual({ parts: [{ text: "INSTR" }, { text: "BIZ" }, { text: "TURN" }] });
    expect(body.tools).toEqual([
      {
        functionDeclarations: [
          { name: "check_availability", description: "d", parametersJsonSchema: request.tools[0]?.inputSchema },
        ],
      },
    ]);
    expect(body.contents).toEqual([
      { role: "user", parts: [{ text: "Bonjour" }] },
      { role: "model", parts: [{ text: "earlier answer" }] },
      { role: "user", parts: [{ text: "lundi ?" }] },
      request.messages[3]?.providerContent, // replayed unchanged, thought signature included
      {
        role: "user",
        parts: [{ functionResponse: { id: "fc1", name: "check_availability", response: { slots: [] } } }],
      },
    ]);
  });

  it("maps the answer to provider-neutral blocks, skips thoughts and keeps the raw content for replay", async () => {
    const fetch = fakeFetch({ status: 200, body: okBody });
    const r = await new GeminiProvider({ apiKey: "k", fetch }).complete(request);
    expect(r.stop).toBe("tool_calls");
    expect(r.content).toEqual([
      { type: "text", text: "Je vérifie." },
      {
        type: "tool_call",
        id: expect.any(String) as string,
        name: "check_availability",
        input: { date: "2026-12-08" },
      },
    ]);
    expect(r.providerContent).toEqual(okBody.candidates[0]?.content);
    expect(r.usage).toEqual({ inputTokens: 1000, cacheReadTokens: 200, outputTokens: 80 });
    expect(r.model).toBe(DEFAULT_GEMINI_MODEL);
  });

  it("answers a call that came without an id by name only, as Gemini sent it", async () => {
    const fetch = fakeFetch({ status: 200, body: okBody }, { status: 200, body: okBody });
    const gemini = new GeminiProvider({ apiKey: "k", fetch });
    const first = await gemini.complete(request);
    const call = first.content.find((b) => b.type === "tool_call");
    await gemini.complete({
      ...request,
      messages: [
        ...request.messages,
        { role: "assistant", content: first.content, providerContent: first.providerContent },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              toolCallId: call?.type === "tool_call" ? call.id : "",
              content: "[]",
              isError: true,
            },
          ],
        },
      ],
    });
    const contents = sent(fetch, 1).body.contents as Content[];
    expect(contents.at(-1)).toEqual({
      role: "user",
      parts: [{ functionResponse: { name: "check_availability", response: { error: [] } } }],
    });
  });

  it.each([
    [{ finishReason: "STOP", content: { role: "model", parts: [{ text: "Bonjour !" }] } }, "end"],
    [{ finishReason: "MAX_TOKENS", content: { role: "model", parts: [{ text: "Bon" }] } }, "max_tokens"],
    [{ finishReason: "SAFETY" }, "refusal"],
    [{ finishReason: "MALFORMED_FUNCTION_CALL" }, "other"],
  ])("maps finish reason %#", async (candidate, stop) => {
    const fetch = fakeFetch({ status: 200, body: { candidates: [candidate] } });
    expect((await new GeminiProvider({ apiKey: "k", fetch }).complete(request)).stop).toBe(stop);
  });

  it("treats a blocked prompt as a refusal", async () => {
    const fetch = fakeFetch({ status: 200, body: { promptFeedback: { blockReason: "PROHIBITED_CONTENT" } } });
    const r = await new GeminiProvider({ apiKey: "k", fetch }).complete(request);
    expect(r).toMatchObject({ stop: "refusal", content: [] });
  });

  it("retries rate limits and server errors, then answers", async () => {
    const fetch = fakeFetch({ status: 429, body: {} }, { status: 503, body: {} }, { status: 200, body: okBody });
    const r = await new GeminiProvider({ apiKey: "k", fetch, retryDelayMs: 0 }).complete(request);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(r.stop).toBe("tool_calls");
  });

  it("fails with Google's status and message on a bad request, without retrying", async () => {
    const fetch = fakeFetch({
      status: 400,
      body: { error: { code: 400, status: "INVALID_ARGUMENT", message: "Invalid JSON payload" } },
    });
    await expect(new GeminiProvider({ apiKey: "k", fetch, retryDelayMs: 0 }).complete(request)).rejects.toThrow(
      "Gemini 400 INVALID_ARGUMENT: Invalid JSON payload",
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("thinks at a low level by default: Gemini's own default is too slow for a chat reply", async () => {
    const fetch = fakeFetch({ status: 200, body: okBody });
    await new GeminiProvider({ apiKey: "k", fetch }).complete(request);
    expect(sent(fetch).body.generationConfig).toEqual({ thinkingConfig: { thinkingLevel: "LOW" } });
  });

  it("says which model timed out and after how long", async () => {
    const fetch = vi.fn(() =>
      Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")),
    );
    await expect(new GeminiProvider({ apiKey: "k", fetch, timeoutMs: 45_000 }).complete(request)).rejects.toThrow(
      `Gemini ${DEFAULT_GEMINI_MODEL}: no answer within 45 s`,
    );
  });

  it("maps the effort setting to Gemini's thinking level", async () => {
    const fetch = fakeFetch({ status: 200, body: okBody });
    await new GeminiProvider({ apiKey: "k", fetch, effort: "high" }).complete(request);
    expect(sent(fetch).body.generationConfig).toEqual({ thinkingConfig: { thinkingLevel: "HIGH" } });
  });
});

interface Content {
  role: string;
  parts: unknown[];
}
